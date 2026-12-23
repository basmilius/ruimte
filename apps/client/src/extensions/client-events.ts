import { EXTENSION_MACHINE_EVENTS } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { onMachineEvent, type MachineEvent } from '@/extensions/machine-events';
import { followProjectNodes } from '@/extensions/project-nodes';
import { nodeInfoOf, projectInfoOf } from '@/extensions/slots';
import { defaultCanvases, focusedCanvas, type CanvasState } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import type { ClientEvents } from '../../../../packages/extension/client';

/* The events this window sees itself; the rest only the machine knows the moment of. */
export type WindowEvents = Omit<ClientEvents, MachineEvent>;

type Listener = (event: never) => void;

const listeners = new Map<string, Set<Listener>>();

/*
 * Each listener on its own: one that throws would otherwise end the store's notification, and every one after it hears nothing.
 * Over a copy, since a `Set` goes on over what it gains: one that starts in a listener hears from the next event on.
 */
function emit<Name extends keyof WindowEvents>(name: Name, event: WindowEvents[Name]): void {
    for (const listener of [...(listeners.get(name) ?? [])]) {
        try {
            (listener as (event: WindowEvents[Name]) => void)(event);
        } catch (e) {
            console.error(`A listener of ${name} failed`, e);
        }
    }
}

let started = false;

/* Started with the first listener, so an app with no extension listening does none of this work. */
function start(): void {
    if (started) {
        return;
    }

    started = true;

    let following: StoreApi<CanvasState> | null = null;
    let stopCanvas = (): void => undefined;
    let selected: readonly string[] = focusedCanvas().getState().selection;
    // By its ids, whichever canvas has the focus: a view that is no canvas has nothing selected.
    const tellSelection = ({ selection }: CanvasState): void => {
        if (selection === selected || (selection.length === selected.length && selection.every((id, index) => id === selected[index]))) {
            return;
        }

        selected = selection;
        emit('selection.changed', { nodes: selection.map(nodeInfoOf) });
    };
    const followCanvas = (): void => {
        const canvas = focusedCanvas();

        if (canvas === following) {
            return;
        }

        following = canvas;
        stopCanvas();
        stopCanvas = canvas.subscribe(tellSelection);
        tellSelection(canvas.getState());
    };

    followCanvas();
    followProjectNodes(emit);
    /*
     * The registry, not `activeViewId`: the document names the new view before the registry moves its focus there,
     * and a reload makes a new editor for a view whose id stays.
     */
    defaultCanvases.subscribeShape(followCanvas);
    useDocument.subscribe((state, previous) => {
        if (state.activeViewId !== previous.activeViewId) {
            emit('view.opened', { view: state.activeViewId === null ? null : { id: state.activeViewId } });
        }
    });
    useProject.subscribe((state, previous) => {
        if (state.current?.projectId === previous.current?.projectId) {
            return;
        }

        if (previous.current !== null) {
            emit('project.closed', { project: { id: previous.current.projectId } });
        }

        if (state.current !== null) {
            emit('project.opened', { project: projectInfoOf(state.current) });
        }
    });
}

/* Follows an event of the window for an extension, from this window or from the machine of the project in front. */
export function onExtensionEvent<Name extends keyof ClientEvents>(id: string, name: Name, listener: (event: ClientEvents[Name]) => void): () => void {
    // Told apart here once, which the types of a name out of either list cannot follow.
    return isMachineEvent(name) ? onMachineEvent(id, name, listener as never) : onClientEvent(name as keyof WindowEvents, listener as never);
}

function isMachineEvent(name: string): name is MachineEvent {
    return (EXTENSION_MACHINE_EVENTS as readonly string[]).includes(name);
}

export function onClientEvent<Name extends keyof WindowEvents>(name: Name, listener: (event: WindowEvents[Name]) => void): () => void {
    start();

    const group = listeners.get(name) ?? new Set<Listener>();

    group.add(listener as Listener);
    listeners.set(name, group);

    if (name === 'project.opened') {
        tellOpenProject(group, listener as Listener);
    }

    return () => {
        group.delete(listener as Listener);
    };
}

/* As in `server/`, a project open already comes first, once whoever follows it is done with what it was at. */
function tellOpenProject(group: Set<Listener>, listener: Listener): void {
    const { current } = useProject.getState();

    if (current === null) {
        return;
    }

    queueMicrotask(() => {
        // One that opened meanwhile was told by the event itself.
        if (group.has(listener) && useProject.getState().current?.projectId === current.projectId) {
            (listener as (event: WindowEvents['project.opened']) => void)({ project: projectInfoOf(current) });
        }
    });
}
