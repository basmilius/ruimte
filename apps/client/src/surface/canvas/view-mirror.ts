import { useEffect } from 'react';
import { create } from 'zustand';
import { currentEndpointId, useEndpointId } from '@/state/current-endpoint';
import { dropEndpoint, endpointKey, isOfEndpoint, patchIn, splitKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { isConnectionError, readOnEveryOpen, TransportError, type Transport } from '@/transport-api/transport';
import { transportFor } from '@/transport/index';
import { windowWorkspace } from '@/workspace/window';

/* What one node shows of the view it points at. `snapshot` is null until the file has been read. */
interface ViewMirror<TSnapshot> {
    snapshot: TSnapshot | null;
    /* The view this node points at is not a view of this project any more. */
    gone: boolean;
    /* The last read failed, which says nothing about whether the view still exists. */
    failed: boolean;
    loading: boolean;
}

interface MirrorState<TSnapshot> {
    /* Keyed with `endpointKey` over the view id: a view belongs to a project on one machine. */
    byKey: Record<string, ViewMirror<TSnapshot>>;
}

interface ViewMirrorKind<TSnapshot> {
    /*
     * Every change to what an editor of this kind shows, in every cell, since the view a node mirrors
     * may stand in the cell beside it. An editor emptied on its way off screen reports nothing.
     */
    subscribeSnapshots(listener: (viewId: string, snapshot: TSnapshot) => void): () => void;
    /* What the editor of this view holds right now, with its unsaved edits, or null when none has it. */
    liveSnapshot(viewId: string): TSnapshot | null;
    /* The code the machine refuses `open` with when the project has no such view. */
    notFound: string;
    open(link: Transport, projectId: string, viewId: string): Promise<TSnapshot>;
    /* The writes of an agent, another client or an editor on disk. */
    onChanged(link: Transport, listener: (viewId: string, snapshot: TSnapshot) => void): void;
}

interface ViewMirrorHook<TSnapshot> {
    (viewId: string | null): ViewMirror<TSnapshot> | null;
}

/*
 * What a node that points at a view shows: read once and kept up to date by the daemon's watcher and
 * by the editor while that same view is open. A node is a mirror, never an editor, so nothing here
 * writes; two nodes and the view itself always show the same thing.
 */
export function createViewMirror<TSnapshot>(kind: ViewMirrorKind<TSnapshot>): ViewMirrorHook<TSnapshot> {
    const useMirrors = create<MirrorState<TSnapshot>>(() => ({ byKey: {} }));
    const empty: ViewMirror<TSnapshot> = { snapshot: null, gone: false, failed: false, loading: false };

    const put = (key: string, patch: Partial<ViewMirror<TSnapshot>>): void => {
        useMirrors.setState((state) => ({ byKey: patchIn(state.byKey, key, empty, patch) }));
    };

    const watchers = new Map<string, number>();
    const refresh = (key: string, snapshot: TSnapshot): void => {
        if (watchers.has(key)) {
            put(key, { snapshot, gone: false, failed: false, loading: false });
        }
    };
    /* The socket each machine's change listener sits on; a socket that was replaced needs a new one. */
    const wired = new Map<string, Transport>();
    let wiredStores = false;

    const wireStores = (): void => {
        if (wiredStores) {
            return;
        }
        wiredStores = true;
        kind.subscribeSnapshots((viewId, snapshot) => refresh(endpointKey(currentEndpointId(), viewId), snapshot));
        useProject.subscribe((state, previous) => {
            // Another project has other views; whatever was mirrored belongs to the one that left.
            if (state.current?.projectId !== previous.current?.projectId) {
                const endpointId = currentEndpointId();
                useMirrors.setState((mirrors) => ({ byKey: dropEndpoint(mirrors.byKey, endpointId) }));
            }
        });
    };

    const wireEndpoint = (endpointId: string): void => {
        const link = transportFor(endpointId);
        if (!link || wired.get(endpointId) === link) {
            return;
        }
        wired.set(endpointId, link);
        kind.onChanged(link, (viewId, snapshot) => refresh(endpointKey(endpointId, viewId), snapshot));
        readOnEveryOpen(link, () => {
            if ([...watchers.keys()].some((key) => isOfEndpoint(key, endpointId))) {
                void reload(endpointId);
            }
        });
    };

    const load = (endpointId: string, viewId: string): void => {
        const projectId = useProject.getState().current?.projectId;
        const link = transportFor(endpointId);
        if (!projectId || !link) {
            return;
        }
        const key = endpointKey(endpointId, viewId);
        // A view already open in a cell is in that editor, with the edits it has not saved yet.
        const editor = kind.liveSnapshot(viewId);
        if (editor !== null) {
            put(key, { snapshot: editor, gone: false, failed: false, loading: false });
            return;
        }
        put(key, { loading: true });
        void kind
            .open(link, projectId, viewId)
            .then((snapshot) => put(key, { snapshot, gone: false, failed: false, loading: false }))
            .catch((error: unknown) => {
                // Still loading then, since the link reads again once it is back.
                if (isConnectionError(error)) {
                    return;
                }

                if (error instanceof TransportError && error.code === kind.notFound) {
                    put(key, { snapshot: null, gone: true, failed: false, loading: false });
                } else {
                    put(key, { failed: true, loading: false });
                }
            });
    };

    const reload = async (endpointId: string): Promise<void> => {
        const connection = windowWorkspace()?.connection;

        // A machine that restarted has no project open until the workspace opened it there again.
        if (connection?.endpointId === endpointId) {
            await connection.projects.whenOpen();
        }

        for (const key of watchers.keys()) {
            if (isOfEndpoint(key, endpointId)) {
                load(endpointId, splitKey(key).id);
            }
        }
    };

    /* What one node shows, kept while the node is on screen. Nothing is closed: the editor owns that. */
    return (viewId) => {
        const endpointId = useEndpointId();
        const key = viewId ? endpointKey(endpointId, viewId) : null;

        useEffect(() => {
            if (!viewId || !key) {
                return;
            }
            wireStores();
            wireEndpoint(endpointId);
            const others = watchers.get(key) ?? 0;
            watchers.set(key, others + 1);
            // A row nobody watched missed every change since.
            if (others === 0 || !useMirrors.getState().byKey[key]) {
                load(endpointId, viewId);
            }
            return () => {
                const left = (watchers.get(key) ?? 1) - 1;
                if (left > 0) {
                    watchers.set(key, left);
                    return;
                }
                watchers.delete(key);
            };
        }, [endpointId, key, viewId]);

        return useMirrors((state) => (key ? (state.byKey[key] ?? null) : null));
    };
}
