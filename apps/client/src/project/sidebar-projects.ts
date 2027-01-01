import { useEffect, useState } from 'react';
import { z } from 'zod';
import { create, createStore, useStore } from 'zustand';
import { useEndpoints, type Endpoint } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { listedEndpoints } from '@/state/local-machine';
import { followOtherWindows } from '@/state/other-windows';
import { storedJson, stringList } from '@/state/stored-json';
import { publishBackgroundWaitingSince } from '@/state/waiting';
import { machineTransport, pool } from '@/transport/index';
import { SidebarWatch, type SidebarMachineSnapshot } from './sidebar-watch';

export function sidebarProjectKey(endpointId: string, projectId: string): string {
    return JSON.stringify([endpointId, projectId]);
}

const SIDEBAR_PROJECTS_STORAGE_KEY = 'ruimte.sidebar.projects';
const storedCollapsed = storedJson(SIDEBAR_PROJECTS_STORAGE_KEY, stringList);

function readCollapsed(): string[] {
    return storedCollapsed.read() ?? [];
}

/*
 * The order of the projects in "All open projects", per client like which ones are folded. A project
 * that closes keeps its key here, so it comes back in its old place when it opens again.
 */
const SIDEBAR_ORDER_STORAGE_KEY = 'ruimte.sidebar.order';
const storedOrder = storedJson(SIDEBAR_ORDER_STORAGE_KEY, stringList);

function readOrder(): string[] {
    return storedOrder.read() ?? [];
}

const SIDEBAR_FOLDED_CHATS_STORAGE_KEY = 'ruimte.sidebar.folded-chats';
const storedFoldedChats = storedJson(SIDEBAR_FOLDED_CHATS_STORAGE_KEY, stringList);

function readFoldedChats(): string[] {
    return storedFoldedChats.read() ?? [];
}

export interface SidebarSeparator {
    id: string;
    /* Empty for a bare line. */
    label: string;
    folded: boolean;
}

/* Its place is a key in the order beside the projects', which no project key (a JSON array) can be. */
export function separatorKey(id: string): string {
    return `separator:${id}`;
}

const SIDEBAR_SEPARATORS_STORAGE_KEY = 'ruimte.sidebar.separators';
const storedSeparators = storedJson(
    SIDEBAR_SEPARATORS_STORAGE_KEY,
    z.array(z.unknown()).transform((items) =>
        items.flatMap((item) => {
            const parsed = z.object({ id: z.string(), label: z.string(), folded: z.boolean().optional() }).safeParse(item);
            return parsed.success ? [{ ...parsed.data, folded: parsed.data.folded ?? false }] : [];
        })
    )
);

function readSeparators(): SidebarSeparator[] {
    return storedSeparators.read() ?? [];
}

/*
 * `stored` with `key` moved to `index` among the keys on screen (`visible`, in the order they show). The
 * keys of projects not on screen keep their place among the rest, so each comes back where it was.
 */
export function moveInOrder(stored: readonly string[], visible: readonly string[], key: string, index: number): string[] {
    const others = visible.filter((one) => one !== key);
    const to = Math.max(0, Math.min(index, others.length));
    const rest = stored.filter((one) => one !== key);
    if (others.length === 0) {
        return [key, ...rest];
    }
    if (to < others.length) {
        const before = rest.indexOf(others[to]!);
        return before === -1 ? [...rest, key] : [...rest.slice(0, before), key, ...rest.slice(before)];
    }
    const after = rest.indexOf(others[others.length - 1]!);
    return after === -1 ? [...rest, key] : [...rest.slice(0, after + 1), key, ...rest.slice(after + 1)];
}

/* Where the separators show: each before the first project on screen that follows it in `order`, the rest after the last one. */
export interface SeparatorPlaces {
    before: Record<string, SidebarSeparator[]>;
    trailing: SidebarSeparator[];
}

export function placeSeparators(order: readonly string[], onScreen: readonly string[], separators: readonly SidebarSeparator[]): SeparatorPlaces {
    const byKey = new Map(separators.map((separator) => [separatorKey(separator.id), separator]));
    const shown = new Set(onScreen);
    const before: Record<string, SidebarSeparator[]> = {};
    let pending: SidebarSeparator[] = [];
    for (const key of order) {
        const separator = byKey.get(key);
        if (separator) {
            pending.push(separator);
        } else if (shown.has(key)) {
            if (pending.length > 0) {
                before[key] = pending;
            }
            pending = [];
        }
    }
    return { before, trailing: pending };
}

/* Projects and separators in the order they show, which is what a move counts places in. */
export function movableKeys(projects: readonly string[], places: SeparatorPlaces): string[] {
    return [
        ...projects.flatMap((key) => [...(places.before[key] ?? []).map((separator) => separatorKey(separator.id)), key]),
        ...places.trailing.map((separator) => separatorKey(separator.id))
    ];
}

/* A bare line has nothing to unfold it by, so it never hides what follows. */
function hidesProjects(separator: SidebarSeparator): boolean {
    return separator.folded && separator.label !== '';
}

export function foldedProjects(movable: readonly string[], separators: readonly SidebarSeparator[]): Set<string> {
    const folded = new Set(separators.filter(hidesProjects).map((separator) => separatorKey(separator.id)));
    const hidden = new Set<string>();
    let hiding = false;
    for (const key of movable) {
        if (key.startsWith('separator:')) {
            hiding = folded.has(key);
        } else if (hiding) {
            hidden.add(key);
        }
    }
    return hidden;
}

/* The order with the projects it has no place for yet: at the end, or above the folded headings that would hide them there. */
export function withNewProjects(order: readonly string[], added: readonly string[], separators: readonly SidebarSeparator[]): string[] {
    const byKey = new Map(separators.map((separator) => [separatorKey(separator.id), separator]));
    let at = order.length;

    for (let i = order.length - 1; i >= 0; i--) {
        const separator = byKey.get(order[i]!);

        if (separator === undefined) {
            continue;
        }

        if (!hidesProjects(separator)) {
            break;
        }

        at = i;
    }

    return [...order.slice(0, at), ...added, ...order.slice(at)];
}

export const useSidebarProjects = create<{
    order: string[];
    collapsed: string[];
    expandedViews: Record<string, string[]>;
    collapse(key: string, collapsed: boolean): void;
    expandView(key: string, viewId: string, expanded: boolean): void;
    /* The chats whose sub-agents a person folded away, by `endpointKey`. */
    foldedChats: string[];
    foldChat(key: string, folded: boolean): void;
    separators: SidebarSeparator[];
    /* The separator whose label is being typed, which only the window that added or renamed it shows. */
    renamingSeparatorId: string | null;
    newViewFor: string | null;
    setOrder(order: string[]): void;
    move(visible: readonly string[], key: string, index: number): void;
    addSeparator(visible: readonly string[], index: number): void;
    foldSeparator(id: string, folded: boolean): void;
    renameSeparator(id: string, label: string): void;
    removeSeparator(id: string): void;
    setRenamingSeparator(id: string | null): void;
    askNewView(key: string | null): void;
    reload(): void;
}>((set, get) => {
    const saveSeparators = (separators: SidebarSeparator[]): void => {
        storedSeparators.write(separators);
        set({ separators });
    };
    return {
        order: readOrder(),
        collapsed: readCollapsed(),
        expandedViews: {},
        foldedChats: readFoldedChats(),
        separators: readSeparators(),
        renamingSeparatorId: null,
        newViewFor: null,
        collapse(key, collapsed) {
            set((state) => {
                const next = collapsed ? [...new Set([...state.collapsed, key])] : state.collapsed.filter((id) => id !== key);
                storedCollapsed.write(next);
                return { collapsed: next };
            });
        },
        expandView(key, viewId, expanded) {
            set((state) => {
                const before = state.expandedViews[key] ?? [];
                return {
                    expandedViews: { ...state.expandedViews, [key]: expanded ? [...new Set([...before, viewId])] : before.filter((id) => id !== viewId) }
                };
            });
        },
        foldChat(key, folded) {
            const others = get().foldedChats.filter((chat) => chat !== key);
            const next = folded ? [...others, key] : others;
            storedFoldedChats.write(next);
            set({ foldedChats: next });
        },
        setOrder(order) {
            storedOrder.write(order);
            set({ order });
        },
        move(visible, key, index) {
            get().setOrder(moveInOrder(get().order, visible, key, index));
        },
        addSeparator(visible, index) {
            const separator = { id: crypto.randomUUID(), label: '', folded: false };
            saveSeparators([...get().separators, separator]);
            set({ renamingSeparatorId: separator.id });
            get().setOrder(moveInOrder(get().order, visible, separatorKey(separator.id), index));
        },
        foldSeparator(id, folded) {
            saveSeparators(get().separators.map((separator) => (separator.id === id ? { ...separator, folded } : separator)));
        },
        renameSeparator(id, label) {
            saveSeparators(get().separators.map((separator) => (separator.id === id ? { ...separator, label } : separator)));
        },
        removeSeparator(id) {
            saveSeparators(get().separators.filter((separator) => separator.id !== id));
            get().setOrder(get().order.filter((key) => key !== separatorKey(id)));
        },
        setRenamingSeparator(id) {
            set({ renamingSeparatorId: id });
        },
        askNewView(key) {
            set({ newViewFor: key });
        },
        reload() {
            set({ collapsed: readCollapsed(), foldedChats: readFoldedChats(), order: readOrder(), separators: readSeparators() });
        }
    };
});

// Loaded with the sidebar, which only a workspace draws, so the start screen does not listen for it.
for (const key of [SIDEBAR_PROJECTS_STORAGE_KEY, SIDEBAR_FOLDED_CHATS_STORAGE_KEY, SIDEBAR_ORDER_STORAGE_KEY, SIDEBAR_SEPARATORS_STORAGE_KEY]) {
    followOtherWindows(key, () => useSidebarProjects.getState().reload());
}

/* What this window already observes of these machines, so a list that comes back does not start out as loading. */
function observedSnapshots(endpointIds: readonly string[]): Record<string, SidebarMachineSnapshot> {
    const observed: Record<string, SidebarMachineSnapshot> = {};

    for (const id of endpointIds) {
        const snapshot = sidebarMachineSnapshot(id);

        if (snapshot !== null) {
            observed[id] = snapshot;
        }
    }

    return observed;
}

/* Watches these machines without drawing again on what they say, for whoever only has to keep them observed. */
export function useSidebarMachineWatch(enabled: boolean, endpointIds: readonly string[], holdsLink = true) {
    const ids = [...endpointIds].sort().join('\0');
    const [store] = useState(() =>
        createStore<{ snapshots: Record<string, SidebarMachineSnapshot> }>(() => ({ snapshots: enabled ? observedSnapshots(endpointIds) : {} }))
    );
    // Kept per machine across changes of the set, so a machine joining the sidebar does not make every other one ask again.
    const [watched] = useState(() => new Map<string, () => void>());
    useEffect(() => {
        if (!enabled) {
            return;
        }
        return () => {
            watched.forEach((stop) => stop());
            watched.clear();
            store.setState({ snapshots: {} });
        };
    }, [enabled, holdsLink, store, watched]);
    useEffect(() => {
        if (!enabled) {
            return;
        }
        const wanted = new Set(ids.split('\0'));
        for (const [endpointId, stop] of [...watched]) {
            if (!wanted.has(endpointId)) {
                stop();
                watched.delete(endpointId);
                store.setState((before) => ({ snapshots: Object.fromEntries(Object.entries(before.snapshots).filter(([id]) => id !== endpointId)) }));
            }
        }
        for (const endpoint of listedEndpoints(useEndpoints.getState().endpoints)) {
            if (wanted.has(endpoint.id) && !watched.has(endpoint.id)) {
                const show = (snapshot: SidebarMachineSnapshot): void =>
                    store.setState((before) => ({ snapshots: { ...before.snapshots, [endpoint.id]: snapshot } }));

                watched.set(endpoint.id, watchSidebarMachine(endpoint, show, holdsLink));
            }
        }
    }, [enabled, ids, holdsLink, store, watched]);
    return store;
}

export function useSidebarMachines(enabled: boolean, endpointIds: readonly string[], holdsLink = true): Record<string, SidebarMachineSnapshot> {
    const store = useSidebarMachineWatch(enabled, endpointIds, holdsLink);

    return useStore(store, (state) => state.snapshots);
}

const machineWatches = new Map<string, { watcher: SidebarWatch; release: (() => void) | null; readers: number; holders: number }>();

/* Reading what is already observed starts neither a watcher nor a machine link. */
export function sidebarMachineSnapshot(endpointId: string): SidebarMachineSnapshot | null {
    return machineWatches.get(endpointId)?.watcher.getSnapshot() ?? null;
}

/* Tab badges and notifications only observe an existing link; the all-project sidebar keeps its existing hold. All read one watcher. */
export function watchSidebarMachine(endpoint: Endpoint, listener: (snapshot: SidebarMachineSnapshot) => void, holdsLink: boolean): () => void {
    let shared = machineWatches.get(endpoint.id);

    if (shared === undefined) {
        shared = { watcher: new SidebarWatch(machineTransport(endpoint.id)), release: null, readers: 0, holders: 0 };
        machineWatches.set(endpoint.id, shared);
    }

    const held = shared;
    const { watcher } = held;
    held.readers++;

    if (holdsLink && held.holders++ === 0) {
        held.release = pool.hold(endpoint);
    }

    const show = (): void => {
        const snapshot = watcher.getSnapshot();
        const dates = new Map(
            Object.entries(snapshot.waitingSince)
                .filter(([key]) => key.startsWith('terminal:'))
                .map(([key, at]) => [endpointKey(endpoint.id, key.slice('terminal:'.length)), at])
        );
        publishBackgroundWaitingSince(endpoint.id, dates);
        listener(snapshot);
    };
    const off = watcher.subscribe(show);
    show();

    return () => {
        off();
        held.readers--;

        if (holdsLink && --held.holders === 0) {
            held.release?.();
            held.release = null;
        }

        if (held.readers === 0) {
            watcher.dispose();
            machineWatches.delete(endpoint.id);
            publishBackgroundWaitingSince(endpoint.id, null);
        }
    };
}
