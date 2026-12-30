import type { ProjectViewLocal } from '@ruimte/contracts';
import { createStore, type StoreApi } from 'zustand';
import type { CameraFields, CameraSlice } from '@/canvas-model/camera-slice';
import { cameraOfView } from '@/canvas-model/math';

let frozen = false;

/* Set by the window (`workspace/window.ts`) while the project on screen is let go of, or is only still drawn. */
export function setEditsFrozen(on: boolean): void {
    frozen = on;
}

/* Runs a change that is no edit of a person: the project client takes back or cleans up what a save on the way out may not hold. */
export function pastFreeze<T>(change: () => T): T {
    const before = frozen;
    frozen = false;

    try {
        return change();
    } finally {
        frozen = before;
    }
}

interface Taking {
    loading: boolean;
    merging?: boolean;
    reloading?: boolean;
}

/* Whether a change is one a store with a count of its edits counts. */
export function countsEdit(next: { edits: number }, state: { edits: number }): boolean {
    return next.edits > state.edits;
}

type Change<T> = Partial<T> | ((state: T) => Partial<T>);

/*
 * The store of an editor of the open project, whose every change goes through one `set`. While the project is frozen that
 * drops an edit, which would be on screen and in no save, whoever makes it. A load and a change of another writer still come
 * in, and so does what is no edit, such as the camera.
 */
export function createEditorStore<T extends Taking>(
    isEdit: (next: T, state: T) => boolean,
    create: (set: (change: Change<T>) => void, get: () => T) => T
): StoreApi<T> {
    return createStore<T>((write, get) => {
        const set = (change: Change<T>): void => {
            if (!frozen) {
                write(change);

                return;
            }

            const state = get();
            const changed = typeof change === 'function' ? change(state) : change;
            const next = { ...state, ...changed };

            if (next.loading || next.merging === true || next.reloading === true || !isEdit(next, state)) {
                write(changed);
            }
        };

        return create(set, get);
    });
}

/* What an editor of a file of its own (a project, a drawing, a diagram) knows about its save. */
interface SavedFileFields<Document> {
    rev: number;
    dirty: boolean;
    conflict: Document | null;
    error: string | null;
}

export interface SavedFileSetters<Document> {
    setRev(rev: number): void;
    setDirty(dirty: boolean): void;
    setConflict(conflict: Document | null): void;
    setError(error: string | null): void;
}

export function savedFileSetters<Document>(set: (partial: Partial<SavedFileFields<Document>>) => void): SavedFileSetters<Document> {
    return {
        setRev(rev) {
            set({ rev });
        },
        setDirty(dirty) {
            set({ dirty });
        },
        setConflict(conflict) {
            set({ conflict });
        },
        setError(error) {
            set({ error });
        }
    };
}

/*
 * Ends a load: the camera goes where the view last stood on this machine, or waits for a size to do
 * so. With no camera stored the view opens on everything it holds, once there is room.
 */
export function finishLoad(
    set: (partial: Partial<CameraFields> & { loading?: boolean }) => void,
    get: () => CameraSlice,
    local: ProjectViewLocal | null
): void {
    const stored = local?.camera ?? null;
    if (stored !== null) {
        const camera = cameraOfView(stored, get().viewport);
        set(camera === null ? { pendingCamera: { kind: 'view', view: stored } } : { camera });
    }
    set({ loading: false });
    if (stored === null) {
        get().fitAll();
    }
}

/*
 * The editors of the open project that hold a single view each, by view id. A store per view is what
 * lets a grid of cells edit several of them without any knowing the others exist.
 */
export interface EditorRegistry<T> {
    /*
     * The editor of no view at all. A project whose view on screen is a chat or a terminal has no
     * canvas to read, and this is what it reads instead: empty, one per registry, never saved.
     */
    readonly blank: StoreApi<T>;
    /* The editor of a view on screen, made the first time it is asked for. */
    of(viewId: string): StoreApi<T>;
    /* The editor of a view only when it is on screen; a view nobody opened has none. */
    peek(viewId: string): StoreApi<T> | null;
    /* Every editor that is alive, in the order they opened, which is what a save walks over. */
    live(): [string, StoreApi<T>][];
    release(viewId: string): void;
    /* Everything outside this list is released, which is what a layout change comes down to. */
    keep(viewIds: readonly string[]): void;
    subscribe(listener: (viewId: string, state: T, previous: T) => void): () => void;

    /*
     * Which of these editors the keyboard is in. It is the view of the focused cell, mirrored here by
     * the document store, so a reader can resolve "the canvas in front of me" from the registry alone
     * rather than having to hold the document store as well.
     */
    focused(): string | null;
    focus(viewId: string | null): void;
    /* Which editors there are and which one has the focus, never what is inside them. */
    subscribeShape(listener: () => void): () => void;
}

/*
 * A registry over the store factory of one editor. It owns the subscriptions of what it made, so a
 * reader subscribes once here instead of rewiring itself every time a cell opens or closes.
 */
export function createEditorRegistry<T>(create: () => StoreApi<T>, blank: StoreApi<T> = create()): EditorRegistry<T> {
    const editors = new Map<string, StoreApi<T>>();
    const offs = new Map<string, () => void>();
    const listeners = new Set<(viewId: string, state: T, previous: T) => void>();
    const shapeListeners = new Set<() => void>();
    let focused: string | null = null;

    const announce = (): void => {
        for (const listener of [...shapeListeners]) {
            listener();
        }
    };

    const release = (viewId: string): void => {
        if (!editors.has(viewId)) {
            return;
        }
        offs.get(viewId)?.();
        offs.delete(viewId);
        editors.delete(viewId);
        announce();
    };

    return {
        blank,

        of(viewId) {
            const known = editors.get(viewId);
            if (known) {
                return known;
            }
            const store = create();
            editors.set(viewId, store);
            offs.set(
                viewId,
                store.subscribe((state, previous) => {
                    for (const listener of listeners) {
                        listener(viewId, state, previous);
                    }
                })
            );
            announce();
            return store;
        },

        peek: (viewId) => editors.get(viewId) ?? null,

        live: () => [...editors.entries()],

        release,

        keep(viewIds) {
            const kept = new Set(viewIds);
            for (const viewId of [...editors.keys()]) {
                if (!kept.has(viewId)) {
                    release(viewId);
                }
            }
        },

        subscribe(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },

        focused: () => focused,

        focus(viewId) {
            if (focused === viewId) {
                return;
            }
            focused = viewId;
            announce();
        },

        subscribeShape(listener) {
            shapeListeners.add(listener);
            return () => {
                shapeListeners.delete(listener);
            };
        }
    };
}
