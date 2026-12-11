import {
    isCanvasView,
    ProjectCanvasViewSchema,
    type ProjectCanvasLine,
    type ProjectCanvasView,
    type ProjectContent,
    type ProjectFlags,
    type ProjectLayout,
    type ProjectNode,
    type ProjectView
} from '@ruimte/contracts';
import type { CanvasPatch, MoveOrigin } from '@/state/canvas-model';

/* What the incoming document changes on this client, in the shape the stores take it in. */
interface DocumentChanges {
    /* Whole views. Where they stand in the list is in the merged content, which is what gets loaded. */
    views: ProjectView[];
    /* Per view this client already has, what its canvas has to take in. Only views that take something. */
    canvases: Record<string, CanvasPatch>;
}

export type ProjectMerge = { ok: true; content: ProjectContent; changes: DocumentChanges } | { ok: false; reason: string };

type ViewMerge = { ok: true; view: ProjectView; patch: CanvasPatch | null } | { ok: false; reason: string };

type ElementsMerge<T> = { ok: true; elements: T[]; put: T[]; removed: string[] } | { ok: false; reason: string };

function refuse(reason: string): { ok: false; reason: string } {
    return { ok: false, reason };
}

/*
 * Deep equality that reads a missing key and an undefined one as the same thing. What this client
 * holds went through the stores, what the daemon sent went through JSON, and only one of the two
 * can carry an `undefined`.
 */
export function same(a: unknown, b: unknown): boolean {
    if (a === b) {
        return true;
    }
    if (Array.isArray(a) || Array.isArray(b)) {
        return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]));
    }
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
        return false;
    }
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    return [...new Set([...Object.keys(left), ...Object.keys(right)])].every((key) => same(left[key], right[key]));
}

// Merge coupled values together so coordinates, title source and folded-group state cannot form hybrids.
type FieldGroups = Readonly<Record<string, readonly string[]>>;

const NODE_FIELDS: FieldGroups = {
    frame: ['x', 'y', 'w', 'h'],
    folding: ['collapsed', 'expandedHeight'],
    title: ['title', 'titleSource']
};

// A group's members change on every drop into it, so two writers putting things in one group is no conflict.
const NODE_SETS: ReadonlySet<string> = new Set(['memberIds']);

/*
 * What both sides made of a list of ids: what either added is in, what either took out is gone, in this client's order.
 * A side without the list took nothing out: 0.29 drops a group's members when it opens it and reads them off the frame.
 */
function mergedSet(base: unknown, mine: unknown, theirs: unknown): string[] {
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
    if (!Array.isArray(theirs)) {
        return list(mine);
    }
    if (!Array.isArray(mine)) {
        return list(theirs);
    }
    const was = new Set(list(base));
    const there = new Set(list(theirs));
    const kept = list(mine).filter((id) => !was.has(id) || there.has(id));
    return [...kept, ...list(theirs).filter((id) => !was.has(id) && !kept.includes(id))];
}

const TEXT_FIELDS: FieldGroups = { position: ['x', 'y'] };

const EDGE_FIELDS: FieldGroups = { ends: ['from', 'to', 'fromSide', 'toSide'] };

type FieldsMerge<T> = { ok: true; merged: T; took: boolean } | { ok: false; field: string };

/*
 * The three-way rule for one entry both sides still have, per field. A side that left a field as
 * `base` had it takes the other side's. Only a field both sides changed to different values is a
 * conflict, unless `keepMine` says this client's value stands for it anyway.
 */
function mergeFields<T extends object>(
    base: T,
    mine: T,
    theirs: T,
    groups: FieldGroups,
    keepMine: (field: string) => boolean,
    sets: ReadonlySet<string> = new Set()
): FieldsMerge<T> {
    const was = base as Record<string, unknown>;
    const here = mine as Record<string, unknown>;
    const there = theirs as Record<string, unknown>;
    const grouped = new Map(Object.entries(groups).flatMap(([name, keys]) => keys.map((key) => [key, name] as const)));
    const visited = new Set<string>();
    let merged: Record<string, unknown> | null = null;
    for (const key of new Set([...Object.keys(was), ...Object.keys(here), ...Object.keys(there)])) {
        const name = grouped.get(key) ?? key;
        if (visited.has(name)) {
            continue;
        }
        visited.add(name);
        const keys = groups[name] ?? [key];
        const differs = (left: Record<string, unknown>, right: Record<string, unknown>): boolean => keys.some((field) => !same(left[field], right[field]));
        if (!differs(was, there) || !differs(here, there)) {
            continue;
        }
        if (differs(was, here)) {
            if (keepMine(name)) {
                continue;
            }
            if (!sets.has(name)) {
                return { ok: false, field: name };
            }
            const joined = mergedSet(was[name], here[name], there[name]);
            if (!same(joined, here[name])) {
                merged ??= { ...here };
                merged[name] = joined;
            }
            continue;
        }
        merged ??= { ...here };
        for (const field of keys) {
            // A field the other side dropped is set to undefined rather than left out, so the editor's spread clears it too.
            merged[field] = there[field];
        }
    }
    return merged === null ? { ok: true, merged: mine, took: false } : { ok: true, merged: merged as T, took: true };
}

// Merge entries by id and field with maps because this runs over every canvas on each remote save.
function mergeElements<T extends { id: string }>(
    kind: string,
    base: readonly T[],
    mine: readonly T[],
    theirs: readonly T[],
    groups: FieldGroups,
    keepMine: (id: string, field: string) => boolean = () => false,
    sets: ReadonlySet<string> = new Set()
): ElementsMerge<T> {
    const was = new Map(base.map((element) => [element.id, element]));
    const now = new Map(theirs.map((element) => [element.id, element]));
    const held = new Set(mine.map((element) => element.id));
    const elements: T[] = [];
    const put: T[] = [];
    const removed: string[] = [];
    for (const here of mine) {
        const before = was.get(here.id);
        const there = now.get(here.id);
        if (before === undefined || (there !== undefined && same(before, there))) {
            elements.push(here);
            continue;
        }
        if (there === undefined) {
            if (!same(before, here)) {
                return refuse(`the ${kind} ${here.id} was removed there and changed here`);
            }
            removed.push(here.id);
            continue;
        }
        const fields = mergeFields(before, here, there, groups, (field) => keepMine(here.id, field), sets);
        if (!fields.ok) {
            return refuse(`the ${fields.field} of the ${kind} ${here.id} changed both here and there`);
        }
        elements.push(fields.merged);
        if (fields.took) {
            put.push(fields.merged);
        }
    }
    for (const there of theirs) {
        if (held.has(there.id)) {
            continue;
        }
        const before = was.get(there.id);
        if (before === undefined) {
            elements.push(there);
            put.push(there);
        } else if (!same(before, there)) {
            return refuse(`the ${kind} ${there.id} changed there and was removed here`);
        }
    }
    return { ok: true, elements, put, removed };
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((id, index) => id === right[index]);
}

/*
 * The stacking order of the merged nodes. When only the other side moved the nodes both sides have,
 * those take its order in the places they already hold here; otherwise this client's order stands.
 * Both moving is no conflict: a click brings a node to the front, so it would be a dialog on every
 * other save.
 */
function stackingOf(base: readonly ProjectNode[], mine: readonly ProjectNode[], theirs: readonly ProjectNode[], merged: ProjectNode[]): ProjectNode[] {
    const inBase = new Set(base.map((node) => node.id));
    const inMine = new Set(mine.map((node) => node.id));
    const inTheirs = new Set(theirs.map((node) => node.id));
    const shared = (node: ProjectNode): boolean => inBase.has(node.id) && inMine.has(node.id) && inTheirs.has(node.id);
    const baseOrder = base.filter(shared).map((node) => node.id);
    const theirOrder = theirs.filter(shared).map((node) => node.id);
    if (
        sameOrder(theirOrder, baseOrder) ||
        !sameOrder(
            mine.filter(shared).map((node) => node.id),
            baseOrder
        )
    ) {
        return merged;
    }
    const byId = new Map(merged.map((node) => [node.id, node]));
    let next = 0;
    return merged.map((node) => (shared(node) ? byId.get(theirOrder[next++]!)! : node));
}

/*
 * Where the other side put the nodes and drawn lines this client holds, by id. The merge keeps this
 * client's place for those, so this is the only word the canvas gets of where the file has them.
 */
function placedThere(base: ProjectCanvasView, theirs: ProjectCanvasView, held: ReadonlySet<string>): Record<string, MoveOrigin> {
    const frame = ({ x, y, w, h }: ProjectNode): MoveOrigin => ({ x, y, w, h });
    const ends = ({ x, y, endX, endY }: ProjectCanvasLine): MoveOrigin => ({ x, y, endX, endY });
    const placed: Record<string, MoveOrigin> = {};

    for (const id of held) {
        const node = theirs.nodes.find((there) => there.id === id);
        const nodeWas = base.nodes.find((before) => before.id === id);
        const line = theirs.lines?.find((there) => there.id === id);
        const lineWas = base.lines?.find((before) => before.id === id);

        if (node !== undefined && nodeWas !== undefined && !same(frame(node), frame(nodeWas))) {
            placed[id] = frame(node);
        } else if (line !== undefined && lineWas !== undefined && !same(ends(line), ends(lineWas))) {
            placed[id] = ends(line);
        }
    }

    return placed;
}

function mergeCanvas(base: ProjectCanvasView, mine: ProjectCanvasView, theirs: ProjectCanvasView, held: ReadonlySet<string>): ViewMerge {
    let layouts: ProjectLayout[] | null = null;
    if (!same(base.layouts, theirs.layouts) && !same(mine.layouts, theirs.layouts)) {
        if (!same(base.layouts, mine.layouts)) {
            return refuse(`the arrangements of view ${base.id} changed both here and there`);
        }
        layouts = theirs.layouts;
    }

    /*
     * A node under the person's hand keeps the frame it has here, even where the other side moved it
     * too. A dialog in the middle of a drag is worse than either answer, and the save that follows the
     * drag is made against the rev taken in here, so the file ends where the person let go.
     */
    const nodes = mergeElements('node', base.nodes, mine.nodes, theirs.nodes, NODE_FIELDS, (id, field) => field === 'frame' && held.has(id), NODE_SETS);
    if (!nodes.ok) {
        return nodes;
    }
    const texts = mergeElements('text', base.texts, mine.texts, theirs.texts, TEXT_FIELDS);
    if (!texts.ok) {
        return texts;
    }
    const edges = mergeElements('edge', base.edges, mine.edges, theirs.edges, EDGE_FIELDS);
    if (!edges.ok) {
        return edges;
    }
    const lines = mergeElements(
        'line',
        base.lines ?? [],
        mine.lines ?? [],
        theirs.lines ?? [],
        { geometry: ['x', 'y', 'endX', 'endY'] },
        (id, field) => field === 'geometry' && held.has(id)
    );
    if (!lines.ok) {
        return lines;
    }

    const stacked = stackingOf(base.nodes, mine.nodes, theirs.nodes, nodes.elements);
    const view: ProjectCanvasView = {
        ...withNewerKeys(mine, theirs),
        nodes: stacked,
        texts: texts.elements,
        edges: edges.elements,
        ...(lines.elements.length > 0 || mine.lines !== undefined ? { lines: lines.elements } : {}),
        layouts: layouts ?? mine.layouts
    };
    /*
     * An edge needs both of its ends. One running to a node the other side deleted, or to one this
     * client deleted, would be written away by the next save, and silently dropping a line somebody
     * just drew is worse than asking.
     */
    const known = new Set([...view.nodes.map((node) => node.id), ...view.texts.map((text) => text.id)]);
    const dangling = view.edges.find((edge) => !known.has(edge.from) || !known.has(edge.to));
    if (dangling) {
        const end = known.has(dangling.from) ? dangling.to : dangling.from;
        return refuse(`the edge ${dangling.id} runs to ${end}, which this canvas does not have`);
    }

    const order = stacked.map((node) => node.id);
    const moved = !sameOrder(
        order,
        mine.nodes.map((node) => node.id)
    );
    const placed = placedThere(base, theirs, held);
    const hasPlaced = Object.keys(placed).length > 0;
    const changed = moved || layouts !== null || hasPlaced || [nodes, texts, edges, lines].some((merge) => merge.put.length > 0 || merge.removed.length > 0);
    const patch: CanvasPatch = {
        nodes: nodes.put,
        texts: texts.put,
        edges: edges.put,
        ...(lines.put.length > 0 ? { lines: lines.put } : {}),
        removed: { nodes: nodes.removed, texts: texts.removed, edges: edges.removed, ...(lines.removed.length > 0 ? { lines: lines.removed } : {}) },
        order,
        layouts,
        ...(hasPlaced ? { placedThere: placed } : {})
    };
    return { ok: true, view, patch: changed ? patch : null };
}

// The keys this version stores on a canvas. Any other one a newer Ruimte wrote, and this client never edits it.
const CANVAS_KEYS: ReadonlySet<string> = new Set(Object.keys(ProjectCanvasViewSchema.shape));

/*
 * A canvas as this side has it, with what a newer Ruimte keeps on it as the other side has it now: a field this version
 * does not know cannot have changed here, so theirs is right about it, one they took away included. Without this a
 * field added after this release would go with the next save of an older client that merged a change to it.
 */
function withNewerKeys(mine: ProjectCanvasView, theirs: ProjectCanvasView): ProjectCanvasView {
    const known = Object.entries(mine).filter(([key]) => CANVAS_KEYS.has(key));
    const newer = Object.entries(theirs).filter(([key]) => !CANVAS_KEYS.has(key));
    return Object.fromEntries([...known, ...newer]) as ProjectCanvasView;
}

/*
 * What a view is called and what it wears, apart from what it holds. The name goes with its source,
 * since a rename sets both. The mark of an empty chat goes with them: the daemon drops it on the first
 * message, the moment that message renames the view here.
 */
// The symbol and the image are one mark: picking a symbol takes the image away, so they move and conflict together.
const VIEW_LABELS: readonly (readonly string[])[] = [['name', 'titleSource'], ['icon', 'iconImage'], ['empty']];

function fieldsOf(view: ProjectView, keys: readonly string[]): Record<string, unknown> {
    return Object.fromEntries(keys.map((key) => [key, (view as Record<string, unknown>)[key]]));
}

function withoutLabels(view: ProjectView): Record<string, unknown> {
    const { name: _name, titleSource: _titleSource, icon: _icon, iconImage: _iconImage, empty: _empty, ...rest } = view as Record<string, unknown>;
    return rest;
}

/*
 * Three-way per label. A side that left the name or the icon alone takes the other side's, so a
 * rename in another client lands beside an edit here. Only the same label changed differently on
 * both sides is a conflict.
 */
function mergeLabels(base: ProjectView, mine: ProjectView, theirs: ProjectView, merged: ProjectView): ViewMerge {
    let view = merged as Record<string, unknown>;
    for (const keys of VIEW_LABELS) {
        const was = fieldsOf(base, keys);
        const here = fieldsOf(mine, keys);
        const there = fieldsOf(theirs, keys);
        if (same(was, there) || same(here, there)) {
            continue;
        }
        if (!same(was, here)) {
            return keys[0] === 'name'
                ? refuse(`the view ${base.id} was renamed to "${String(there.name)}" there and to "${String(here.name)}" here`)
                : refuse(`the ${keys[0]} of the view ${base.id} changed both here and there`);
        }
        // A label theirs dropped goes as a missing key, the shape the stores and the file both use.
        view = Object.fromEntries(Object.entries({ ...view, ...there }).filter(([key, value]) => !keys.includes(key) || value !== undefined));
    }
    return { ok: true, view: view as ProjectView, patch: null };
}

function mergeView(base: ProjectView, mine: ProjectView, theirs: ProjectView, held: ReadonlySet<string>): ViewMerge {
    if (base.kind !== theirs.kind) {
        return refuse(`the view ${base.id} became a ${theirs.kind}`);
    }
    if (!isCanvasView(base) || !isCanvasView(theirs) || !isCanvasView(mine)) {
        // Everything but a canvas holds one thing, so there is nothing in it that could be added to.
        return same(withoutLabels(base), withoutLabels(theirs)) ? mergeLabels(base, mine, theirs, mine) : refuse(`the view ${base.id} changed`);
    }
    const canvas = mergeCanvas(base, mine, theirs, held);
    if (!canvas.ok) {
        return canvas;
    }
    const labels = mergeLabels(base, mine, theirs, canvas.view);
    return labels.ok ? { ...canvas, view: labels.view } : labels;
}

function idsOf(views: readonly ProjectView[], within: ReadonlySet<string>): string[] {
    return views.map((view) => view.id).filter((id) => within.has(id));
}

/*
 * `primary` in its own order, with every id of `secondary` that is missing from it put right after
 * the nearest id before it in `secondary` that already stands, or first when there is none. Only
 * ids in `present` take part. A view deleted on one side has no place to keep.
 */
function interleave(primary: readonly string[], secondary: readonly string[], present: ReadonlySet<string>): string[] {
    const order = primary.filter((id) => present.has(id));
    secondary.forEach((id, index) => {
        if (!present.has(id) || order.includes(id)) {
            return;
        }
        const before = secondary
            .slice(0, index)
            .reverse()
            .find((candidate) => order.includes(candidate));
        order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
    });
    return order;
}

/*
 * Three-way per id, the rule a field of a node follows. When both sides flagged one id differently
 * this client's flag stands rather than refusing the whole document: a flag is a mark, not work.
 */
function mergeFlags(base: ProjectFlags = {}, mine: ProjectFlags = {}, theirs: ProjectFlags = {}): ProjectFlags {
    const merged: ProjectFlags = { ...mine };
    for (const id of new Set([...Object.keys(base), ...Object.keys(theirs)])) {
        if (base[id] === theirs[id] || mine[id] !== base[id]) {
            continue;
        }
        if (theirs[id] === undefined) {
            delete merged[id];
        } else {
            merged[id] = theirs[id];
        }
    }
    return merged;
}

/*
 * Three-way merge by id and field. Local edits win unless both sides changed the same field,
 * deleted a changed entry or orphaned an edge. Nodes in `handled` keep their local frame.
 */
export function mergeProject(base: ProjectContent, mine: ProjectContent, theirs: ProjectContent, handled: ReadonlySet<string> = new Set()): ProjectMerge {
    if (base.name !== theirs.name) {
        return refuse(`the project was renamed to "${theirs.name}"`);
    }
    if (base.color !== theirs.color) {
        return refuse('the color of the project changed');
    }
    if (!same(base.icon, theirs.icon)) {
        return refuse('the icon of the project changed');
    }

    const known = new Map(base.views.map((view) => [view.id, view]));
    const lost = base.views.find((view) => !theirs.views.some((candidate) => candidate.id === view.id));
    if (lost) {
        return refuse(`the view ${lost.id} was removed`);
    }

    const held = new Map(mine.views.map((view) => [view.id, view]));
    const merged = new Map<string, ProjectView>();
    const added: ProjectView[] = [];
    const canvases: Record<string, CanvasPatch> = {};
    for (const view of theirs.views) {
        const before = known.get(view.id);
        const standing = held.get(view.id);
        if (!before) {
            if (standing) {
                return refuse(`the view ${view.id} arrived, and this client already has one with that id`);
            }
            added.push(view);
            continue;
        }
        if (!standing) {
            // Deleted here and untouched there. This client's deletion stands, and takes it with it.
            if (!same(before, view)) {
                return refuse(`the view ${view.id} changed after this client removed it`);
            }
            continue;
        }
        const outcome = mergeView(before, standing, view, handled);
        if (!outcome.ok) {
            return outcome;
        }
        merged.set(view.id, outcome.view);
        if (outcome.patch) {
            canvases[view.id] = outcome.patch;
        }
    }

    /*
     * The order is three-way over the views both sides still have. A side that kept the order of
     * `base` takes the other side's; both moving them is a conflict unless they agree. The views only
     * one side has go beside the view they followed on that side.
     */
    const shared = new Set(base.views.map((view) => view.id).filter((id) => held.has(id)));
    const baseOrder = idsOf(base.views, shared);
    const mineOrder = idsOf(mine.views, shared);
    const theirOrder = idsOf(theirs.views, shared);
    const movedHere = !sameOrder(mineOrder, baseOrder);
    const movedThere = !sameOrder(theirOrder, baseOrder);
    if (movedHere && movedThere && !sameOrder(mineOrder, theirOrder)) {
        return refuse('the views were put in another order both here and there');
    }
    const fresh = new Map(added.map((view) => [view.id, view]));
    const present = new Set([...mine.views.map((view) => view.id), ...fresh.keys()]);
    const mineIds = mine.views.map((view) => view.id);
    const theirIds = theirs.views.map((view) => view.id);
    const order = movedThere && !movedHere ? interleave(theirIds, mineIds, present) : interleave(mineIds, theirIds, present);
    const views = order.map((id) => merged.get(id) ?? fresh.get(id) ?? held.get(id)!);

    return {
        ok: true,
        content: {
            name: mine.name,
            color: mine.color,
            ...(mine.icon ? { icon: mine.icon } : {}),
            views,
            flags: mergeFlags(base.flags, mine.flags, theirs.flags)
        },
        changes: { views: added, canvases }
    };
}
