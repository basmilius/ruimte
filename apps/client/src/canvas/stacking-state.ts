import type { StoreApi } from 'zustand';
import { useCanvas, useCanvasStore, type CanvasState } from '@/state/canvas';
import { stackingOrder, type StackedNode } from '@/surface/canvas/stacking';

export interface StackingState {
    readonly z: Readonly<Record<string, number>>;
    readonly groupTopZ: number;
    readonly topZ: number;
}

const COMPACT_LIMIT = 1_000_000;

function writeZ(record: Record<string, number>, id: string, value: number): void {
    if (id === '__proto__') {
        Object.defineProperty(record, id, { value, enumerable: true, configurable: true, writable: true });
    } else {
        record[id] = value;
    }
}

function readZ(record: Readonly<Record<string, number>>, id: string): number | undefined {
    return Object.hasOwn(record, id) ? record[id] : undefined;
}

function uniqueLast(ids: readonly string[]): string[] {
    if (ids.length < 2) {
        return [...ids];
    }

    const seen = new Set<string>();
    const out: string[] = [];

    for (let i = ids.length - 1; i >= 0; i--) {
        const id = ids[i]!;

        if (!seen.has(id)) {
            seen.add(id);
            out.push(id);
        }
    }

    out.reverse();

    return out;
}

/** Group ids in their paint order (outer before inner), using `stackingOrder` only when two or more groups exist. */
export function orderedGroupIds(nodes: Record<string, StackedNode>, order: readonly string[]): string[] {
    const groupIds: string[] = [];

    for (const id of order) {
        if (nodes[id]?.kind === 'group') {
            groupIds.push(id);
        }
    }

    if (groupIds.length < 2) {
        return groupIds;
    }

    const ranks = stackingOrder(nodes, groupIds);

    return uniqueLast(groupIds).sort((first, second) => (readZ(ranks, first) ?? 0) - (readZ(ranks, second) ?? 0));
}

function sameStacking(previous: StackingState, nextZ: Readonly<Record<string, number>>, groupTopZ: number, topZ: number, count: number): boolean {
    if (previous.groupTopZ !== groupTopZ || previous.topZ !== topZ || Object.keys(previous.z).length !== count) {
        return false;
    }

    for (const id in nextZ) {
        if (Object.hasOwn(nextZ, id) && readZ(previous.z, id) !== readZ(nextZ, id)) {
            return false;
        }
    }

    return true;
}

/*
 * Advances a monotonic per-node z-index map for `order` while keeping every untouched sibling at its
 * existing z-index. Bringing a node to the front bumps only that node to `++topZ`, so sibling
 * `NodeFrame`s keep the same `z` prop and match the relative order of `stackingOrder`.
 */
export function advanceStacking(previous: StackingState | null, order: readonly string[], groups: readonly string[]): StackingState {
    const base = previous !== null && previous.topZ < COMPACT_LIMIT ? previous : null;
    const uniqueGroups = uniqueLast(groups);
    const groupSet = new Set(uniqueGroups);
    const rest = uniqueLast(order.filter((id) => !groupSet.has(id)));
    const z: Record<string, number> = {};
    let lastGroupZ = 0;

    for (const id of uniqueGroups) {
        const prior = base === null ? undefined : readZ(base.z, id);
        const value = prior !== undefined && prior <= base!.groupTopZ && prior > lastGroupZ ? prior : lastGroupZ + 1;
        writeZ(z, id, value);
        lastGroupZ = value;
    }

    const groupTopZ = lastGroupZ;
    let lastZ = groupTopZ;
    let topZ = Math.max(base?.topZ ?? 0, groupTopZ);

    for (const id of rest) {
        const prior = base === null ? undefined : readZ(base.z, id);

        if (prior !== undefined && prior > base!.groupTopZ && prior > lastZ) {
            writeZ(z, id, prior);
            lastZ = prior;
        } else {
            topZ = Math.max(topZ, lastZ) + 1;
            writeZ(z, id, topZ);
            lastZ = topZ;
        }
    }

    if (base !== null && sameStacking(base, z, groupTopZ, topZ, uniqueGroups.length + rest.length)) {
        return base;
    }

    return { z, groupTopZ, topZ };
}

interface CachedStacking {
    viewId: string | null;
    order: readonly string[];
    groupsKey: string;
    stacking: StackingState;
}

const stackingCaches = new WeakMap<StoreApi<CanvasState>, CachedStacking>();

function stackingOf(store: StoreApi<CanvasState>, state: CanvasState): StackingState {
    const cached = stackingCaches.get(store);
    const groups = orderedGroupIds(state.nodes, state.order);
    const groupsKey = groups.join('\n');

    if (cached !== undefined && !state.loading && cached.viewId === state.viewId && cached.order === state.order && cached.groupsKey === groupsKey) {
        return cached.stacking;
    }

    const prior = cached !== undefined && !state.loading && cached.viewId === state.viewId ? cached.stacking : null;
    const stacking = advanceStacking(prior, state.order, groups);
    stackingCaches.set(store, { viewId: state.viewId, order: state.order, groupsKey, stacking });

    return stacking;
}

/* Subscribes to the canvas's monotonic z-index map without re-rendering when node geometry changes. */
export function useCanvasStacking(): StackingState {
    const store = useCanvasStore();

    return useCanvas((state) => stackingOf(store, state));
}
