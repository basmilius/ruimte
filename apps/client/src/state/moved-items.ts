import {
    isCanvasView,
    itemsMoveEffects,
    lineEndOf,
    withItemsOnView,
    type ItemsMove,
    type ItemsMoveEffects,
    type ItemsMoveTarget,
    type ProjectCanvasLine,
    type ProjectCanvasView,
    type ProjectEdge,
    type ProjectNode,
    type ProjectText,
    type ProjectView
} from '@ruimte/contracts';
import type { CanvasPatch } from '@/state/canvas-model';

/*
 * What an undo of a move needs: what moved and where it stood, and what the move left in its place on
 * both canvases. An undo puts back only these, and only while they are still as the move left them.
 */
export interface MovedItems extends Omit<ItemsMove, 'views'> {
    /* The stacking of each kind on the source before the move, so what comes back takes its old place. */
    sourceOrder: { nodes: string[]; texts: string[]; lines: string[]; edges: string[] };
    /* Each item as it stood on the source, of which an undo takes the place and a group's members. */
    before: { nodes: ProjectNode[]; texts: ProjectText[]; lines: ProjectCanvasLine[] };
    /* Each item as the move put it on the target, which is what an undo expects to find there. */
    after: { nodes: ProjectNode[]; texts: ProjectText[]; lines: ProjectCanvasLine[] };
    /* Groups that stayed and let go of what moved, as they were and as the move left them. */
    groups: { before: ProjectNode; after: ProjectNode }[];
}

/*
 * A move between canvases as this client remembers it, so the undo key takes it back from either canvas
 * and the redo key makes it again. Only in memory: a project that is loaded again starts without any.
 */
export interface CrossMove {
    /* The id the step of this move carries in the history of both canvases. */
    id: string;
    /* What the move did as it was last made; making it again replaces this. */
    moved: MovedItems;
    /* The name of the target, for making a canvas again that the way back took away. */
    targetName: string;
    /* Whether each canvas was in the shared file when a person agreed to the move, which both ways hold the project to. */
    shared: { source: boolean; target: boolean };
    /* True while the move is taken back. */
    undone: boolean;
    /* The canvases of the move that stood in no cell when it was made, so no history holds its step for them. */
    unheld: string[];
}

/*
 * What a refused step of a move between canvases carries in its details. A canvas's own undo never
 * refuses, so the key that asked reads this to say why nothing came back.
 */
export const CROSS_MOVE_REFUSED = { crossMove: true } as const;

export function isCrossMoveRefusal(details: unknown): boolean {
    return typeof details === 'object' && details !== null && (details as { crossMove?: unknown }).crossMove === true;
}

/*
 * A move as the project stands, with what it changes besides where things are. The dialog that asks
 * and the action that saves both weigh a move here, so a person never confirms another list than the
 * one the save is held to.
 */
export interface WeighedItemsMove {
    move: ItemsMove;
    effects: ItemsMoveEffects;
    /* Whether each canvas is in the shared file; a canvas the move makes is private, as every new view is. */
    shared: { source: boolean; target: boolean };
}

export function weighItemsMove(
    views: readonly ProjectView[],
    sharedViews: readonly string[],
    sourceViewId: string,
    ids: readonly string[],
    target: ItemsMoveTarget,
    offset?: { x: number; y: number }
): WeighedItemsMove | null {
    const move = withItemsOnView(views, sourceViewId, ids, target, offset);

    if (move === null) {
        return null;
    }

    const shared = { source: sharedViews.includes(sourceViewId), target: !move.created && sharedViews.includes(move.targetViewId) };

    return { move, effects: itemsMoveEffects(move, shared), shared };
}

export function canvasIn(views: readonly ProjectView[], viewId: string): ProjectCanvasView | null {
    const view = views.find((candidate) => candidate.id === viewId);

    return view && isCanvasView(view) ? view : null;
}

function byIdOf<T extends { id: string }>(items: readonly T[]): Map<string, T> {
    return new Map(items.map((item) => [item.id, item]));
}

/* What the move did, read off the views on either side of it. Null when the move names a canvas neither list has. */
export function movedItemsOf(before: readonly ProjectView[], move: ItemsMove): MovedItems | null {
    const source = canvasIn(before, move.sourceViewId);
    const left = canvasIn(move.views, move.sourceViewId);
    const target = canvasIn(move.views, move.targetViewId);

    if (source === null || left === null || target === null) {
        return null;
    }

    const pick = <T extends { id: string }>(items: readonly T[], ids: readonly string[]): T[] => {
        const byId = byIdOf(items);

        return ids.flatMap((id) => byId.get(id) ?? []);
    };

    const kept = byIdOf(left.nodes);
    const { views: _views, ...rest } = move;

    return {
        ...rest,
        sourceOrder: {
            nodes: source.nodes.map((node) => node.id),
            texts: source.texts.map((text) => text.id),
            lines: (source.lines ?? []).map((line) => line.id),
            edges: source.edges.map((edge) => edge.id)
        },
        before: { nodes: pick(source.nodes, move.nodeIds), texts: pick(source.texts, move.textIds), lines: pick(source.lines ?? [], move.lineIds) },
        after: { nodes: pick(target.nodes, move.nodeIds), texts: pick(target.texts, move.textIds), lines: pick(target.lines ?? [], move.lineIds) },
        groups: source.nodes.flatMap((node) => {
            const now = kept.get(node.id);

            return node.kind === 'group' && now !== undefined && now !== node ? [{ before: node, after: now }] : [];
        })
    };
}

function sameIds(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
    const first = new Set(left ?? []);
    const second = new Set(right ?? []);

    return first.size === second.size && [...first].every((id) => second.has(id));
}

/* The fields of a group that say what it holds, as `from` has them; a field `from` lacks goes. */
function withMembersOf(node: ProjectNode, from: ProjectNode): ProjectNode {
    const { memberIds: _memberIds, membersListed: _membersListed, ...rest } = node;

    return {
        ...rest,
        ...(from.memberIds === undefined ? {} : { memberIds: [...from.memberIds] }),
        ...(from.membersListed === undefined ? {} : { membersListed: from.membersListed })
    };
}

/* `back` put into `current` where `order` had each, after the nearest item before it that is still there. */
function withReturned<T extends { id: string }>(current: readonly T[], back: readonly T[], order: readonly string[]): T[] {
    const result = [...current];
    const returning = byIdOf(back);
    let after = -1;

    for (const id of order) {
        const item = returning.get(id);

        if (item !== undefined) {
            result.splice(after + 1, 0, item);
            after += 1;
            returning.delete(id);

            continue;
        }

        const at = result.findIndex((candidate) => candidate.id === id);

        if (at !== -1) {
            after = at;
        }
    }

    result.push(...returning.values());

    return result;
}

export type MovedItemsBack = { views: ProjectView[]; empty: boolean } | { stale: string };

/*
 * The views with what a move took put back on its source, where and as it stood, the lines it cut
 * drawn again and the groups it left holding what they held. Only what the move touched is weighed:
 * an item gone from the target or moved there, a group there or here that took in or let go of
 * something, a line drawn to what moved, or an end of a cut line that is gone makes the undo stale.
 * Anything else (a chat that renamed itself, a node added elsewhere) stays as it is now.
 * `empty` says the target is left with nothing on it.
 */
export function withMovedItemsBack(views: readonly ProjectView[], moved: MovedItems): MovedItemsBack {
    const source = canvasIn(views, moved.sourceViewId);
    const target = canvasIn(views, moved.targetViewId);

    if (source === null) {
        return { stale: 'The canvas the items came from is gone.' };
    }

    if (target === null) {
        return { stale: 'The canvas the items went to is gone.' };
    }

    const movedIds = new Set([...moved.nodeIds, ...moved.textIds, ...moved.lineIds]);
    const there = { nodes: byIdOf(target.nodes), texts: byIdOf(target.texts), lines: byIdOf(target.lines ?? []) };
    const sourceIds = new Set([...source.nodes, ...source.texts, ...(source.lines ?? [])].map((item) => item.id));

    if ([...movedIds].some((id) => sourceIds.has(id))) {
        return { stale: 'Some of the moved items are back on their canvas already.' };
    }

    const nodes: ProjectNode[] = [];

    for (const after of moved.after.nodes) {
        const now = there.nodes.get(after.id);

        if (now === undefined || now.x !== after.x || now.y !== after.y) {
            return { stale: 'A moved item was moved or deleted on its new canvas.' };
        }

        if (now.kind === 'group' && !sameIds(now.memberIds, after.memberIds)) {
            return { stale: 'A moved group took in or let go of something.' };
        }

        // `before` and `after` hold the same ids, both read off the move.
        const was = moved.before.nodes.find((node) => node.id === after.id)!;
        const placed = { ...now, x: was.x, y: was.y };
        nodes.push(now.kind === 'group' ? withMembersOf(placed, was) : placed);
    }

    const texts: ProjectText[] = [];

    for (const after of moved.after.texts) {
        const now = there.texts.get(after.id);

        if (now === undefined || now.x !== after.x || now.y !== after.y) {
            return { stale: 'A moved text was moved or deleted on its new canvas.' };
        }

        const was = moved.before.texts.find((text) => text.id === after.id)!;
        texts.push({ ...now, x: was.x, y: was.y });
    }

    const lines: ProjectCanvasLine[] = [];

    for (const after of moved.after.lines) {
        const now = there.lines.get(after.id);

        if (now === undefined || now.x !== after.x || now.y !== after.y || now.endX !== after.endX || now.endY !== after.endY) {
            return { stale: 'A moved line was moved or deleted on its new canvas.' };
        }

        const was = moved.before.lines.find((line) => line.id === after.id)!;
        lines.push({ ...now, x: was.x, y: was.y, endX: was.endX, endY: was.endY });
    }

    // A group on the target that took in something that moved there would lose it.
    if (target.nodes.some((node) => node.kind === 'group' && !movedIds.has(node.id) && (node.memberIds ?? []).some((id) => movedIds.has(id)))) {
        return { stale: 'A group on the new canvas took in a moved item.' };
    }

    const targetEnd = (id: string): string => lineEndOf(target.nodes, id);
    const edgesBack: ProjectEdge[] = [];

    for (const edge of target.edges) {
        const from = movedIds.has(targetEnd(edge.from));
        const to = movedIds.has(targetEnd(edge.to));

        if (from !== to) {
            return { stale: 'A line was drawn between a moved item and something on its new canvas.' };
        }

        if (from) {
            edgesBack.push(edge);
        }
    }

    // An end of a cut line is what stayed on the source or what comes back; a later chat of a design goes by its design.
    const endStands = (id: string): boolean => sourceIds.has(lineEndOf(source.nodes, id)) || movedIds.has(lineEndOf(moved.before.nodes, id));
    const takenEdgeIds = new Set([...source.edges, ...target.edges].map((edge) => edge.id));
    const cut = moved.droppedEdges.filter((edge) => !takenEdgeIds.has(edge.id));

    if (cut.some((edge) => !endStands(edge.from) || !endStands(edge.to))) {
        return { stale: 'Something a cut line ran to is gone.' };
    }

    const groupsBack = new Map<string, ProjectNode>();

    for (const { before, after } of moved.groups) {
        const now = source.nodes.find((node) => node.id === before.id);

        // A group deleted since leaves its items loose; one that took in or let go of something is no longer the move's.
        if (now === undefined) {
            continue;
        }

        if (!sameIds(now.memberIds, after.memberIds)) {
            return { stale: 'A group the items left took in or let go of something.' };
        }

        groupsBack.set(now.id, withMembersOf(now, before));
    }

    const leftNodes = target.nodes.filter((node) => !movedIds.has(node.id));
    const leftTexts = target.texts.filter((text) => !movedIds.has(text.id));
    const leftLines = (target.lines ?? []).filter((line) => !movedIds.has(line.id));
    const goingEdges = new Set(edgesBack.map((edge) => edge.id));

    const landed: ProjectCanvasView = {
        ...target,
        nodes: leftNodes,
        texts: leftTexts,
        edges: target.edges.filter((edge) => !goingEdges.has(edge.id)),
        ...(target.lines ? { lines: leftLines } : {})
    };

    const home: ProjectCanvasView = {
        ...source,
        nodes: withReturned(
            source.nodes.map((node) => groupsBack.get(node.id) ?? node),
            nodes,
            moved.sourceOrder.nodes
        ),
        texts: withReturned(source.texts, texts, moved.sourceOrder.texts),
        edges: withReturned(source.edges, [...edgesBack, ...cut], moved.sourceOrder.edges),
        ...(source.lines || lines.length > 0 ? { lines: withReturned(source.lines ?? [], lines, moved.sourceOrder.lines) } : {})
    };

    return {
        views: views.map((view) => (view.id === source.id ? home : view.id === target.id ? landed : view)),
        empty: leftNodes.length === 0 && leftTexts.length === 0 && leftLines.length === 0
    };
}

/*
 * What an editor has to take in to go from one version of its canvas to another, as another writer's
 * change: whole entries for what is new or changed, the ids of what went, and the new order of each kind. Unchanged
 * entries are the same objects in both, which is what the pure operations in contracts hand back.
 */
export function canvasPatchBetween(before: ProjectCanvasView, after: ProjectCanvasView): CanvasPatch {
    const changed = <T extends { id: string }>(was: readonly T[], now: readonly T[]): { put: T[]; removed: string[] } => {
        const old = byIdOf(was);
        const kept = new Set(now.map((item) => item.id));

        return { put: now.filter((item) => old.get(item.id) !== item), removed: was.filter((item) => !kept.has(item.id)).map((item) => item.id) };
    };

    const nodes = changed(before.nodes, after.nodes);
    const texts = changed(before.texts, after.texts);
    const lines = changed(before.lines ?? [], after.lines ?? []);
    const edges = changed(before.edges, after.edges);

    return {
        nodes: nodes.put,
        texts: texts.put,
        lines: lines.put,
        edges: edges.put,
        removed: { nodes: nodes.removed, texts: texts.removed, edges: edges.removed, lines: lines.removed },
        order: after.nodes.map((node) => node.id),
        orderOf: { texts: after.texts.map((text) => text.id), lines: (after.lines ?? []).map((line) => line.id), edges: after.edges.map((edge) => edge.id) },
        layouts: null
    };
}
