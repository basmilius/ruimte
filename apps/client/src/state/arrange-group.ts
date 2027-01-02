import { arrangeRects, CANVAS_GRID, canvasGroupItems, GROUP_HEADER, GROUP_PADDING, groupMemberIds, type GroupItem } from '@ruimte/contracts';
import { snapToGrid as snap, type Point, type Rect } from '@/canvas-model/math';
import type { CanvasNode, CanvasState } from '@/state/canvas';
import type { MoveOrigin } from '@/state/canvas-model';

/* Whether the arrange command is offered for this selection; the menu and the palette share it. */
export function groupArrangeable(selected: CanvasNode | undefined, locks: { move: boolean }): boolean {
    return selected?.kind === 'group' && selected.collapsed !== true && !locks.move;
}

export type ArrangeRefusal = 'collapsed' | 'empty' | 'locked' | 'membership';

type Placement = Pick<CanvasState, 'nodes' | 'texts' | 'lines'>;

/* The places to move to by id, for a drawn line both of its ends. */
type ArrangeResult = { moves: Record<string, MoveOrigin>; frame: Rect } | { refused: ArrangeRefusal };

function snapUp(value: number): number {
    return Math.ceil(value / CANVAS_GRID) * CANVAS_GRID;
}

function itemsOf({ nodes, texts, lines }: Placement): GroupItem[] {
    return canvasGroupItems({ nodes: Object.values(nodes), texts: Object.values(texts), lines: Object.values(lines) });
}

function movedTo<T>(items: Record<string, T>, moves: Record<string, MoveOrigin>): Record<string, T> {
    return Object.fromEntries(Object.entries(items).map(([id, item]) => [id, moves[id] === undefined ? item : { ...item, ...moves[id] }]));
}

/* The canvas with an arrangement carried out. */
export function arrangedPlacement(groupId: string, { nodes, texts, lines }: Placement, moves: Record<string, MoveOrigin>, frame: Rect): Placement {
    const moved = movedTo(nodes, moves);
    moved[groupId] = { ...moved[groupId]!, w: frame.w, h: frame.h };
    return { nodes: moved, texts: movedTo(texts, moves), lines: movedTo(lines, moves) };
}

/* Which ids every group holds, so the frame growing or a node moving can be checked against what it did before. */
function membershipOf(placement: Placement): Map<string, string> {
    const items = itemsOf(placement);
    return new Map(
        Object.values(placement.nodes)
            .filter((node) => node.kind === 'group')
            .map((group) => [group.id, groupMemberIds(group, items).sort().join('\n')])
    );
}

/*
 * The members that stand directly in a group, tidied into a grid under its title bar. A group inside it
 * moves as one block with what it holds, the texts and lines beside it stay where they are, and the frame only ever grows.
 * It refuses where a move or the grown frame would take something into or out of a group that reads its
 * members off positions, since a tidy-up must not regroup anything.
 */
export function arrangeGroupMembers(groupId: string, placement: Placement): ArrangeResult {
    const { nodes, texts, lines } = placement;
    const group = nodes[groupId];
    if (group === undefined || group.kind !== 'group') {
        return { refused: 'empty' };
    }
    if (group.collapsed) {
        return { refused: 'collapsed' };
    }
    const items = itemsOf(placement);
    const memberIds = groupMemberIds(group, items);
    const members = memberIds.flatMap((id) => (nodes[id] === undefined ? [] : [nodes[id]]));
    const inNestedGroup = new Set(members.filter((member) => member.kind === 'group').flatMap((nested) => groupMemberIds(nested, items)));
    const direct = members.filter((member) => !inNestedGroup.has(member.id)).sort((a, b) => a.y - b.y || a.x - b.x);
    if (direct.length === 0) {
        return { refused: 'empty' };
    }

    const placed = arrangeRects(direct, 'grid');
    const originX = Math.min(...direct.map((member) => member.x));
    const originY = Math.min(...direct.map((member) => member.y));
    const targetX = snap(group.x + GROUP_PADDING);
    const targetY = snap(group.y + GROUP_HEADER + GROUP_PADDING);

    const moves: Record<string, MoveOrigin> = {};
    const carry = (carrier: CanvasNode, delta: Point, seen: Set<string>): void => {
        if (carrier.kind !== 'group') {
            return;
        }
        for (const id of groupMemberIds(carrier, items)) {
            if (seen.has(id)) {
                continue;
            }
            seen.add(id);
            const node = nodes[id];
            const line = lines[id];
            const at = node ?? texts[id] ?? line;
            if (at !== undefined) {
                moves[id] = {
                    x: at.x + delta.x,
                    y: at.y + delta.y,
                    ...(line === undefined ? {} : { endX: line.endX + delta.x, endY: line.endY + delta.y })
                };
            }
            if (node !== undefined) {
                carry(node, delta, seen);
            }
        }
    };
    const carried = new Set<string>(direct.map((member) => member.id));
    for (const [index, member] of direct.entries()) {
        const rect = placed[index]!;
        const to = { x: snap(targetX + rect.x - originX), y: snap(targetY + rect.y - originY) };
        if (to.x !== member.x || to.y !== member.y) {
            moves[member.id] = to;
            carry(member, { x: to.x - member.x, y: to.y - member.y }, carried);
        }
    }

    const right = Math.max(...direct.map((member) => (moves[member.id]?.x ?? member.x) + member.w));
    const bottom = Math.max(...direct.map((member) => (moves[member.id]?.y ?? member.y) + member.h));
    const frame: Rect = {
        x: group.x,
        y: group.y,
        w: Math.max(group.w, snapUp(right + GROUP_PADDING - group.x)),
        h: Math.max(group.h, snapUp(bottom + GROUP_PADDING - group.y))
    };

    const before = membershipOf(placement);
    const after = membershipOf(arrangedPlacement(groupId, placement, moves, frame));
    for (const [id, members] of before) {
        if (after.get(id) !== members) {
            return { refused: 'membership' };
        }
    }
    return { moves, frame };
}
