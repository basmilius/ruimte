import { spellsOutMembers, withMemberIds } from '@ruimte/contracts';
import type { CanvasState } from '@/state/canvas';
import { hiddenIn, type CanvasNode, type Snapshot } from '@/state/canvas-model';
import { same } from '@/state/same';

type Content = Pick<CanvasState, 'nodes' | 'texts' | 'lines' | 'edges'>;
type History = Pick<CanvasState, 'past' | 'future' | 'gapMove' | 'moveUnderWay'>;
type Fields = Readonly<Record<string, unknown>>;
type Patcher = (snapshot: Snapshot) => Snapshot;

/* What a step puts back on the canvas. What marks a step belongs to the step and stays behind. */
export function contentOf({
    mark: _mark,
    crossMove: _crossMove,
    emptiedBy: _emptiedBy,
    ...content
}: Snapshot): Pick<CanvasState, 'nodes' | 'order' | 'texts' | 'lines' | 'edges' | 'hidden'> {
    return { ...content, hidden: hiddenIn(content.nodes, content.texts, content.lines) };
}

/*
 * The history with every step in it patched, the moves under way included. Each run starts at the step
 * nearest to the canvas and gets a patcher of its own, which may remember what it met on the way.
 */
export function patchedHistory(s: History, patcher: () => Patcher): History {
    const back = patcher();
    const gapMove = s.gapMove === null ? null : { ...s.gapMove, snapshot: back(s.gapMove.snapshot) };
    const past = s.past.toReversed().map(back).toReversed();
    const move = s.moveUnderWay;
    const own = move === null ? -1 : s.past.indexOf(move.step);

    return {
        past,
        future: s.future.map(patcher()),
        gapMove,
        // The move's step stays the object `past` holds, which is how taking the move back knows that step is still its own.
        moveUnderWay: move === null ? null : { ...move, step: own === -1 ? back(move.step) : past[own]!, future: move.future.map(patcher()) }
    };
}

// Fields that only make sense together, of a node, a text, a line and an edge alike: a step takes over all of a row or none of it.
const COUPLED_FIELDS: readonly (readonly string[])[] = [
    ['x', 'y', 'endX', 'endY'],
    ['h', 'collapsed', 'expandedHeight'],
    ['title', 'titleSource', 'raw'],
    ['color', 'accent', 'accentStrength'],
    ['from', 'to', 'fromSide', 'toSide']
];

// Who is in which group is followed per member (`memberPatcher`).
const MEMBER_FIELDS: ReadonlySet<string> = new Set(['memberIds', 'membersListed']);

interface Write {
    id: string;
    fields: readonly string[];
    before: Fields;
    after: Fields;
}

function writesBetween<T extends object>(before: Readonly<Record<string, T>>, after: Readonly<Record<string, T>>): Write[] {
    if (before === after) {
        return [];
    }

    return Object.entries(before).flatMap(([id, item]) => {
        const now = after[id];

        if (now === undefined || now === item) {
            return [];
        }

        const was = item as Fields;
        const is = now as Fields;
        const changed = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter((key) => !MEMBER_FIELDS.has(key) && !same(was[key], is[key]));
        const rows = new Set(changed.map((key): string | readonly string[] => COUPLED_FIELDS.find((row) => row.includes(key)) ?? key));

        return [...rows].map((row): Write => ({ id, fields: typeof row === 'string' ? [row] : row, before: was, after: is }));
    });
}

function withFields<T extends object>(item: T, { fields, after }: Write): T {
    const next: Record<string, unknown> = { ...(item as Fields) };

    for (const field of fields) {
        if (after[field] === undefined) {
            delete next[field];
        } else {
            next[field] = after[field];
        }
    }

    return next as T;
}

/*
 * Puts `writes` in the items of one step after another, up to the step that holds another value: what lies
 * between is a change with a step of its own, and undoing that one has to bring its value back.
 */
function fieldPatcher(writes: readonly Write[]): <T extends object>(items: Record<string, T>) => Record<string, T> {
    const open = new Set(writes);

    return (items) => {
        let next = items;

        for (const write of open) {
            const held = next[write.id];

            if (held === undefined) {
                continue;
            }

            if (write.fields.some((field) => !same((held as Fields)[field], write.before[field]))) {
                open.delete(write);
                continue;
            }

            if (next === items) {
                next = { ...items };
            }

            next[write.id] = withFields(held, write);
        }

        return next;
    };
}

/* The group that lists each thing; a group that reads its members off its frame lists none. */
function homesIn(nodes: Readonly<Record<string, CanvasNode>>): Map<string, string> {
    return new Map(
        Object.values(nodes).flatMap((node) =>
            node.kind === 'group' && spellsOutMembers(node) ? (node.memberIds ?? []).map((id): [string, string] => [id, node.id]) : []
        )
    );
}

/* The same rule as `fieldPatcher` for who is in which group, per member, so a step never holds one in two groups. */
function memberPatcher(before: Content, after: Content): (snapshot: Snapshot) => Record<string, CanvasNode> {
    const listed = (nodes: Content['nodes'], id: string): boolean => nodes[id] !== undefined && spellsOutMembers(nodes[id]);
    const was = homesIn(before.nodes);
    const is = homesIn(after.nodes);
    const writtenOut = Object.values(after.nodes).filter(
        (node) => node.kind === 'group' && listed(after.nodes, node.id) && before.nodes[node.id] !== undefined && !listed(before.nodes, node.id)
    );

    const open = new Set(
        [...new Set([...was.keys(), ...is.keys()])].filter((id) => {
            const from = was.get(id);
            // A group that no longer spells out its members still has them (an older Ruimte drops the list on a fold).
            const keptByFrame = from !== undefined && after.nodes[from] !== undefined && !listed(after.nodes, from);

            return from !== is.get(id) && !keptByFrame;
        })
    );

    return (snapshot) => {
        const homes = homesIn(snapshot.nodes);
        const lists = new Map<string, string[]>();
        const listOf = (id: string | undefined): string[] | undefined => {
            if (id !== undefined && !lists.has(id) && listed(snapshot.nodes, id)) {
                lists.set(id, [...(snapshot.nodes[id]!.memberIds ?? [])]);
            }

            return id === undefined ? undefined : lists.get(id);
        };

        for (const { id } of writtenOut) {
            if (snapshot.nodes[id] !== undefined && !listed(snapshot.nodes, id)) {
                lists.set(id, []);
            }
        }

        for (const id of open) {
            if (snapshot.nodes[id] === undefined && snapshot.texts[id] === undefined && snapshot.lines[id] === undefined) {
                continue;
            }

            if (homes.get(id) !== was.get(id)) {
                open.delete(id);
                continue;
            }

            const from = listOf(was.get(id));
            from?.splice(from.indexOf(id), 1);
            listOf(is.get(id))?.push(id);
        }

        if (lists.size === 0) {
            return snapshot.nodes;
        }

        return { ...snapshot.nodes, ...Object.fromEntries([...lists].map(([id, members]) => [id, withMemberIds(snapshot.nodes[id]!, members)])) };
    };
}

/* What carries the fields that differ between `before` and `after`, a change without a step of its own, into the steps. */
export function writePatcher(before: Content, after: Content): Patcher {
    const membersMoved = before.nodes !== after.nodes && Object.values(before.nodes).some((node) => node.memberIds !== after.nodes[node.id]?.memberIds);
    const members = membersMoved ? memberPatcher(before, after) : null;
    const nodes = fieldPatcher(writesBetween(before.nodes, after.nodes));
    const texts = fieldPatcher(writesBetween(before.texts, after.texts));
    const lines = fieldPatcher(writesBetween(before.lines, after.lines));
    const byId = (edges: Content['edges']): Record<string, Content['edges'][number]> => Object.fromEntries(edges.map((edge) => [edge.id, edge]));
    const edges = before.edges === after.edges ? null : fieldPatcher(writesBetween(byId(before.edges), byId(after.edges)));
    const edgesOf = (snapshot: Snapshot): Content['edges'] => {
        const written = edges?.(byId(snapshot.edges));

        return written === undefined ? snapshot.edges : snapshot.edges.map((edge) => written[edge.id]!);
    };

    return (snapshot) => ({
        ...snapshot,
        nodes: nodes(members === null ? snapshot.nodes : members(snapshot)),
        texts: texts(snapshot.texts),
        lines: lines(snapshot.lines),
        edges: edgesOf(snapshot)
    });
}

/*
 * A change that makes no step of its own, with the history it leaves: every step takes over the fields it
 * wrote, so an undo or a redo of another change neither brings the old ones back nor loses the new ones.
 */
export function withoutStep(s: Content & History, change: Partial<Content>): Partial<Content & History> {
    return { ...change, ...patchedHistory(s, () => writePatcher(s, { ...s, ...change })) };
}

/* Whether a text still waits for its first words: it is empty, and the last step is the one that placed it. */
export function isUnwritten(s: Pick<CanvasState, 'texts' | 'past'>, id: string): boolean {
    const placing = s.past.at(-1);

    return s.texts[id]?.text === '' && placing !== undefined && placing.texts[id] === undefined;
}

/* The canvas as if the unwritten text `id` was never placed. */
export function withoutUnwritten(s: CanvasState, id: string): Partial<CanvasState> {
    return {
        ...contentOf(s.past.at(-1)!),
        past: s.past.slice(0, -1),
        selection: s.selection.filter((selected) => selected !== id),
        editingTextId: s.editingTextId === id ? null : s.editingTextId
    };
}
