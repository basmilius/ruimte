import { EXTENSION_MACHINE_EVENTS } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { onMachineEvent, type MachineEvent } from '@/extensions/machine-events';
import { followProjectPlaces, type PlacesFollowed } from '@/extensions/project-nodes';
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

let places: PlacesFollowed | null = null;

/* What tells of a node or view already there, after the ones that are new in the same turn. */
function afterPlaces(changing: boolean, tell: () => void): void {
    if (places === null) {
        tell();
    } else {
        places.after(changing, tell);
    }
}

function followSelection(): () => void {
    let following: StoreApi<CanvasState> | null = null;
    let stopCanvas = (): void => undefined;
    let selected: readonly string[] = focusedCanvas().getState().selection;
    // By its ids, whichever canvas has the focus: a view that is no canvas has nothing selected.
    const tellSelection = (): void => {
        const { selection } = focusedCanvas().getState();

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
        stopCanvas = canvas.subscribe((state, previous) => {
            if (state.selection !== previous.selection) {
                afterPlaces(state.nodes !== previous.nodes, tellSelection);
            }
        });
        afterPlaces(false, tellSelection);
    };

    followCanvas();

    /*
     * The registry, not `activeViewId`: the document names the new view before the registry moves its focus there,
     * and a reload makes a new editor for a view whose id stays.
     */
    const stopShape = defaultCanvases.subscribeShape(followCanvas);

    return () => {
        stopShape();
        stopCanvas();
    };
}

function followOpened(): () => void {
    let opened = useDocument.getState().activeViewId;
    const tellOpened = (): void => {
        const { activeViewId } = useDocument.getState();

        if (activeViewId !== opened) {
            opened = activeViewId;
            emit('view.opened', { view: activeViewId === null ? null : { id: activeViewId } });
        }
    };

    return useDocument.subscribe((state, previous) => {
        if (state.activeViewId !== previous.activeViewId) {
            afterPlaces(state.views !== previous.views, tellOpened);
        }
    });
}

function followProject(): () => void {
    return useProject.subscribe((state, previous) => {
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

const NODE_EVENTS = ['node.added', 'node.changed', 'node.removed'] as const;
const VIEW_EVENTS = ['view.added', 'view.changed', 'view.removed'] as const;
// What the window watches for the other events, each only while something listens to one of them.
const FOLLOWS: readonly { events: readonly (keyof WindowEvents)[]; follow: () => () => void }[] = [
    { events: ['selection.changed'], follow: followSelection },
    { events: ['view.opened'], follow: followOpened },
    { events: ['project.opened', 'project.closed'], follow: followProject }
];
const stops = new Map<(typeof FOLLOWS)[number], () => void>();

function heard(events: readonly (keyof WindowEvents)[]): boolean {
    return events.some((name) => (listeners.get(name)?.size ?? 0) > 0);
}

/* Follows what some extension listens to and no more: every node of the project is read again on each change of one. */
function followListeners(): void {
    const nodes = heard(NODE_EVENTS);

    if (nodes || heard(VIEW_EVENTS)) {
        places ??= followProjectPlaces(emit);
        places.followNodes(nodes);
    } else {
        places?.stop();
        places = null;
    }

    for (const each of FOLLOWS) {
        const stop = stops.get(each);

        if (!heard(each.events)) {
            stop?.();
            stops.delete(each);
        } else if (stop === undefined) {
            stops.set(each, each.follow());
        }
    }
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
    const group = listeners.get(name) ?? new Set<Listener>();

    group.add(listener as Listener);
    listeners.set(name, group);
    followListeners();

    if (name === 'project.opened') {
        tellOpenProject(group, listener as Listener);
    }

    return () => {
        group.delete(listener as Listener);
        followListeners();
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
