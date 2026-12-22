import { useChats } from '@adecore/agents-react/state';
import { EXTENSION_MACHINE_EVENTS, extensionChatOf, extensionTerminalStatus } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { onMachineEvent, type MachineEvent } from '@/extensions/machine-events';
import { followProjectNodes } from '@/extensions/project-nodes';
import { nodeInfoOf } from '@/extensions/slots';
import { defaultCanvases, focusedCanvas, type CanvasState } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { splitKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { shownFolderOf, useProject } from '@/state/project';
import { useSessions } from '@/state/sessions';
import type { ClientEvents } from '../../../../packages/extension/client';

/* The events this window sees itself; the rest only the machine knows the moment of. */
export type WindowEvents = Omit<ClientEvents, MachineEvent>;

type Listener = (event: never) => void;

const listeners = new Map<string, Set<Listener>>();

// Each listener on its own: one that throws would otherwise end the store's notification, and every one after it hears nothing.
function emit<Name extends keyof WindowEvents>(name: Name, event: WindowEvents[Name]): void {
    for (const listener of listeners.get(name) ?? []) {
        try {
            (listener as (event: WindowEvents[Name]) => void)(event);
        } catch (e) {
            console.error(`A listener of ${name} failed`, e);
        }
    }
}

/*
 * Whether a chat or session of this key is about the workspace in this window: on its own machine, or a node of its
 * project that runs on another. Every machine of the pool fills the same stores, and another one's are no event here.
 */
function inThisWorkspace(key: string): boolean {
    const { endpointId, id } = splitKey(key);

    return endpointOfNodeId(id) === endpointId;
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
    const followCanvas = (): void => {
        const canvas = focusedCanvas();

        if (canvas === following) {
            return;
        }

        following = canvas;
        stopCanvas();
        stopCanvas = canvas.subscribe((state, previous) => {
            if (state.selection !== previous.selection) {
                emit('selection.changed', { nodes: state.selection.map(nodeInfoOf) });
            }
        });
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
            emit('project.opened', { project: { id: state.current.projectId, name: state.current.name, folder: shownFolderOf(state.current) } });
        }
    });
    // Only the statuses, which stay put while a chat streams its answer.
    useChats.subscribe((state, previous) => {
        if (state.statusByKey === previous.statusByKey) {
            return;
        }

        for (const [key, row] of Object.entries(state.statusByKey)) {
            if (!inThisWorkspace(key)) {
                continue;
            }

            const before = previous.statusByKey[key]?.info;
            const { id } = splitKey(key);

            if (row.info.status !== before?.status) {
                emit('agent.status', { node: { id }, status: extensionChatOf(row.info).status });
            }

            // The turn in flight ended, which waiting on a person does not do: it keeps its turn until it goes on.
            if (before !== undefined && before.activeTurnId !== null && row.info.activeTurnId !== before.activeTurnId) {
                emit('chat.turnFinished', { chat: { id } });
            }
        }
    });
    useSessions.subscribe((state, previous) => {
        for (const [key, row] of Object.entries(state.byKey)) {
            const status = extensionTerminalStatus(row);

            if (status !== extensionTerminalStatus(previous.byKey[key]) && inThisWorkspace(key)) {
                emit('agent.status', { node: { id: splitKey(key).id }, status });
            }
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

    return () => {
        group.delete(listener as Listener);
    };
}
