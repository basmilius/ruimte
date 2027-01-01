import { containerIds, groupFrame, groupsGrownAround, spellsOutMembers, withMemberIds, type ProjectCanvasLine } from '@ruimte/contracts';
import { parentGroupOf } from '@/canvas-model/editable-gaps';
import { snapLine } from '@/canvas-model/line-geometry';
import { snapToGrid, unionOf, type Point, type Rect } from '@/canvas-model/math';
import type { CanvasNode, CanvasState } from '@/state/canvas';
import { withoutStep } from '@/state/canvas-history';
import {
    boundsOfElement,
    carriedByGroups,
    droppedIntoGroups,
    membersOf,
    pushed,
    remember,
    snapshotOf,
    withMembersWritten,
    withoutMembersOutside,
    type CanvasGet,
    type CanvasSet,
    type MoveUnderWay
} from '@/state/canvas-model';
import { gapFrames } from '@/state/element-frames';

/* A group as it stands now, holding what `was` held and saying so the way `was` did. */
function withMembersAs(now: CanvasNode, was: CanvasNode): CanvasNode {
    const { memberIds: _memberIds, membersListed: _membersListed, ...rest } = now;

    return {
        ...rest,
        ...(was.memberIds === undefined ? {} : { memberIds: was.memberIds }),
        ...(was.membersListed === undefined ? {} : { membersListed: was.membersListed })
    };
}

function sameRect(first: Rect, second: Rect): boolean {
    return first.x === second.x && first.y === second.y && first.w === second.w && first.h === second.h;
}

type Placed = Pick<CanvasState, 'nodes' | 'texts' | 'lines'>;

/* What `content` places, with everything in `origins` back where it stood, a line with both of its ends. */
function putBack(content: Placed, origins: MoveUnderWay['origins']): Placed {
    const nodes = { ...content.nodes };
    const texts = { ...content.texts };
    const lines = { ...content.lines };

    for (const [id, origin] of Object.entries(origins)) {
        if (nodes[id] !== undefined) {
            nodes[id] = { ...nodes[id], ...origin };
        } else if (texts[id] !== undefined) {
            texts[id] = { ...texts[id], ...origin };
        } else if (lines[id] !== undefined) {
            lines[id] = { ...lines[id], ...origin };
        }
    }

    return { nodes, texts, lines };
}

/*
 * `content` with what the move carried back where the move picked it up, and the member lists its first step wrote
 * out as they were. Only where the move put things: another writer's change taken in meanwhile is nothing this move made.
 */
function withMoveTakenBack<Content extends Placed>(content: Content, move: MoveUnderWay): Content {
    const before = move.step;
    const { nodes, texts, lines } = putBack(content, move.origins);

    // A list another writer has set since is theirs, and stays.
    for (const [id, members] of Object.entries(move.wrote)) {
        const now = nodes[id];
        const was = before.nodes[id];

        if (now !== undefined && was !== undefined && now.memberIds === members) {
            nodes[id] = withMembersAs(now, was);
        }
    }

    return { ...content, nodes, texts, lines };
}

/* What a move of the selection places: the selection, and what its groups carry as they stand. */
function placedBy(state: Placed & Pick<CanvasState, 'selection'>): string[] {
    return [...state.selection, ...carriedByGroups(state.nodes, state.texts, state.selection, state.lines)];
}

/* `known` with where each of `ids` stands, for the ones it does not hold yet; the same record when it holds them all. */
function withOrigins(known: MoveUnderWay['origins'], state: Placed, ids: readonly string[]): MoveUnderWay['origins'] {
    let origins = known;

    for (const id of ids) {
        const at = state.nodes[id] ?? state.texts[id];
        const line = state.lines[id];

        if (origins[id] !== undefined || (at === undefined && line === undefined)) {
            continue;
        }

        if (origins === known) {
            origins = { ...known };
        }

        origins[id] = at === undefined ? { x: line!.x, y: line!.y, endX: line!.endX, endY: line!.endY } : { x: at.x, y: at.y };
    }

    return origins;
}

function movedSelection(state: Placed, ids: readonly string[], place: (at: Point) => Point, line: (line: ProjectCanvasLine) => ProjectCanvasLine): Placed {
    const { nodes, texts, lines } = state;
    let nextNodes = nodes;
    let nextTexts = texts;
    let nextLines = lines;

    for (const id of ids) {
        const node = nextNodes[id];

        if (node) {
            const moved = place(node);

            if (moved.x !== node.x || moved.y !== node.y) {
                if (nextNodes === nodes) {
                    nextNodes = { ...nodes };
                }

                nextNodes[id] = { ...node, ...moved };
            }
        } else if (nextTexts[id]) {
            const text = nextTexts[id];
            const moved = place(text);

            if (moved.x !== text.x || moved.y !== text.y) {
                if (nextTexts === texts) {
                    nextTexts = { ...texts };
                }

                nextTexts[id] = { ...text, ...moved };
            }
        } else if (nextLines[id]) {
            const current = nextLines[id];
            const moved = line(current);

            if (moved.x !== current.x || moved.y !== current.y || moved.endX !== current.endX || moved.endY !== current.endY) {
                if (nextLines === lines) {
                    nextLines = { ...lines };
                }

                nextLines[id] = moved;
            }
        }
    }

    return { nodes: nextNodes, texts: nextTexts, lines: nextLines };
}

/* The nodes with every group around `ids` grown until it holds them; the same record when no frame had to grow. */
function grownAround(state: Pick<CanvasState, 'nodes' | 'texts'>, ids: readonly string[], containers: ReadonlyMap<string, string>): Record<string, CanvasNode> {
    const grown = groupsGrownAround({ nodes: Object.values(state.nodes), texts: Object.values(state.texts) }, ids, containers);

    return grown.every((node) => state.nodes[node.id] === node) ? state.nodes : Object.fromEntries(grown.map((node) => [node.id, node]));
}

export function createCanvasGestureSlice(
    set: CanvasSet,
    get: CanvasGet
): Pick<
    CanvasState,
    | 'moveSelected'
    | 'settleMove'
    | 'takeBackMove'
    | 'resizeNode'
    | 'resizeNodes'
    | 'setResizing'
    | 'setDerivedCard'
    | 'leaveDerivedCard'
    | 'setGesturing'
    | 'setPanning'
    | 'setHoverGroup'
    | 'beginGapMove'
    | 'moveGapNodes'
    | 'endGapMove'
    | 'heldNodeIds'
    | 'toggleLock'
> {
    return {
        moveSelected(dx, dy, first = false) {
            const s = get();
            if (s.locks.move) {
                return;
            }
            // A drag may end in any group, so before anything moves every group writes out what it holds where things stand now.
            const needsMembersWritten = first && Object.values(s.nodes).some((node) => node.kind === 'group' && !spellsOutMembers(node));
            const start = needsMembersWritten ? { ...s, nodes: withMembersWritten(s) } : s;
            const ids = placedBy(start);
            const moved = movedSelection(
                start,
                ids,
                (at) => ({ x: at.x + dx, y: at.y + dy }),
                (line) => snapLine({ ...line, x: line.x + dx, y: line.y + dy, endX: line.endX + dx, endY: line.endY + dy })
            );
            if (!first) {
                const move = s.moveUnderWay;
                // What a group took in since the last step is picked up where it stands now, before this step moves it.
                const origins = move === null ? null : withOrigins(move.origins, s, ids);

                set(move === null || origins === move.origins ? moved : { ...moved, moveUnderWay: { ...move, origins: origins! } });

                return;
            }

            const remembered = remember(s);
            // The groups written out just now are the ones that are no longer the node the canvas held.
            const wrote = Object.fromEntries(
                Object.values(start.nodes).flatMap((node) => (node === s.nodes[node.id] || node.memberIds === undefined ? [] : [[node.id, node.memberIds]]))
            );

            set({ ...moved, ...remembered, moveUnderWay: { step: remembered.past.at(-1)!, future: s.future, origins: withOrigins({}, start, ids), wrote } });
        },
        settleMove() {
            const s = get();
            const moved = movedSelection(s, placedBy(s), (at) => ({ x: snapToGrid(at.x), y: snapToGrid(at.y) }), snapLine);
            const carried = new Set(s.selection.flatMap((id) => [...carriedByGroups(moved.nodes, moved.texts, [id], moved.lines)]));
            set({
                ...moved,
                nodes: droppedIntoGroups(
                    moved,
                    s.selection.filter((id) => !carried.has(id))
                ),
                moveUnderWay: null
            });
        },
        takeBackMove() {
            const s = get();
            const move = s.moveUnderWay;

            if (move === null) {
                return;
            }

            const placed = withMoveTakenBack({ nodes: s.nodes, texts: s.texts, lines: s.lines }, move);
            const at = s.past.lastIndexOf(move.step);

            if (at === -1) {
                set({ ...placed, moveUnderWay: null });

                return;
            }

            // A step another edit made since was taken while the move stood, so it is put back without the move too.
            const since = s.past.slice(at + 1).map((step) => withMoveTakenBack(step, move));

            // Only a move that is still the last step gives back the redo history it emptied: a later edit emptied it again.
            set({ ...placed, moveUnderWay: null, past: [...s.past.slice(0, at), ...since], ...(since.length === 0 ? { future: move.future } : {}) });
        },
        resizeNode(id, rect) {
            get().resizeNodes({ [id]: rect });
        },
        resizeNodes(rects) {
            const s = get();
            const changes = Object.entries(rects).filter(([id, rect]) => s.nodes[id] !== undefined && !sameRect(s.nodes[id], rect));
            if (s.locks.resize || changes.length === 0) {
                return;
            }
            const resized = (nodes: CanvasState['nodes']): CanvasState['nodes'] => ({
                ...nodes,
                ...Object.fromEntries(changes.map(([id, rect]) => [id, { ...nodes[id]!, ...rect }]))
            });
            const homes = s.resizeHomes;
            if (homes === null || !changes.some(([id]) => homes.ids.includes(id))) {
                set(withoutStep(s, { nodes: resized(s.nodes) }));
                return;
            }
            if (homes.started) {
                set({ nodes: resized(s.nodes) });
                return;
            }
            // What a group holds is written out before its frame changes, or it would follow the frame.
            const group = s.resizing === null ? undefined : s.nodes[s.resizing];
            const nodes =
                group?.kind === 'group' && !spellsOutMembers(group)
                    ? { ...s.nodes, [group.id]: withMemberIds(group, membersOf(group, s.nodes, s.texts, s.lines)) }
                    : s.nodes;
            set({ nodes: resized(nodes), resizeHomes: { ...homes, started: true }, ...remember(s) });
        },
        setResizing(id, also = []) {
            set((s) => {
                if (id === null) {
                    if (s.resizing === null || s.resizeHomes?.started !== true) {
                        return { resizing: null, resizeHomes: null };
                    }
                    const grown = grownAround(s, [...s.resizeHomes.ids], s.resizeHomes.containers);
                    return { resizing: null, resizeHomes: null, nodes: withoutMembersOutside({ ...s, nodes: grown }, s.resizing) };
                }
                if (s.resizing !== null || s.nodes[id] === undefined) {
                    return { resizing: id };
                }
                return {
                    resizing: id,
                    // Which group each node is in is read now: a frame that reads positions may no longer hold a node that grew.
                    resizeHomes: {
                        ids: [id, ...also],
                        containers: containerIds(Object.values(s.nodes), [...Object.values(s.nodes), ...Object.values(s.texts)]),
                        started: false
                    }
                };
            });
        },
        setDerivedCard(id, card) {
            set((s) => {
                const next = { ...s.derivedCards };
                if (card === null) {
                    delete next[id];
                } else {
                    next[id] = card;
                }
                return { derivedCards: next };
            });
        },
        leaveDerivedCard(id, next) {
            set((s) => {
                if (s.navigationId !== id) {
                    return {};
                }
                return { navigationId: s.derivedCards[next] !== undefined || s.nodes[next] !== undefined ? next : null };
            });
        },
        setGesturing(gesturing) {
            if (get().gesturing !== gesturing) {
                set({ gesturing });
            }
        },
        setPanning(panning) {
            if (get().panning !== panning) {
                set({ panning });
            }
        },
        setHoverGroup(id) {
            if (get().hoverGroupId !== id) {
                set({ hoverGroupId: id });
            }
        },
        beginGapMove(ids, fixed = []) {
            const state = get();
            const frames = gapFrames(state);
            if (state.locks.move || state.gapMove !== null || ids.length === 0 || ids.some((id) => frames[id] === undefined)) {
                return false;
            }
            const carried: Record<string, string> = {};
            for (const id of ids) {
                for (const member of carriedByGroups(state.nodes, state.texts, [id], state.lines)) {
                    if (!ids.includes(member)) {
                        carried[member] = id;
                    }
                }
            }
            const origins = withOrigins({}, state, [...ids, ...Object.keys(carried)]);
            const parentIds = new Set<string>();
            const nodes = Object.values(frames);
            for (const id of ids) {
                let parent = parentGroupOf(frames[id]!, nodes);
                while (parent !== null && !parentIds.has(parent)) {
                    parentIds.add(parent);
                    parent = parentGroupOf(state.nodes[parent]!, nodes);
                }
            }
            const parents = [...parentIds]
                .sort((first, second) => state.nodes[first]!.w * state.nodes[first]!.h - state.nodes[second]!.w * state.nodes[second]!.h)
                .map((id) => ({ id, members: membersOf(state.nodes[id]!, state.nodes, state.texts, state.lines) }));
            set({ gapMove: { snapshot: snapshotOf(state), origins, carried, parents, fixed }, gesturing: true });
            return true;
        },
        moveGapNodes(offsets) {
            const state = get();
            const move = state.gapMove;
            if (move === null || state.locks.move) {
                return;
            }
            let nodes = state.nodes;
            let texts = state.texts;
            let lines = state.lines;
            let changed = false;
            for (const [id, origin] of Object.entries(move.origins)) {
                const offset = offsets[move.carried[id] ?? id];
                const element = nodes[id] ?? texts[id] ?? lines[id];
                if (!offset || !element) {
                    continue;
                }
                const point = { x: origin.x + offset.x, y: origin.y + offset.y };
                if (element.x === point.x && element.y === point.y) {
                    continue;
                }
                changed = true;
                if (nodes[id]) {
                    if (nodes === state.nodes) {
                        nodes = { ...state.nodes };
                    }
                    nodes[id] = { ...nodes[id]!, ...point };
                } else if (texts[id]) {
                    if (texts === state.texts) {
                        texts = { ...state.texts };
                    }
                    texts[id] = { ...texts[id]!, ...point };
                } else if (lines[id]) {
                    if (lines === state.lines) {
                        lines = { ...state.lines };
                    }
                    const original = move.snapshot.lines[id]!;
                    lines[id] = snapLine({ ...lines[id], ...point, endX: original.endX + offset.x, endY: original.endY + offset.y });
                }
            }
            if (changed) {
                set({ nodes, texts, lines });
            }
        },
        endGapMove(cancel = false) {
            const state = get();
            const move = state.gapMove;
            if (move === null) {
                return;
            }
            let { nodes, texts, lines } = state;
            const changed = Object.entries(move.origins).some(([id, point]) => {
                const element = nodes[id] ?? texts[id] ?? lines[id];
                return element !== undefined && (element.x !== point.x || element.y !== point.y);
            });
            if (cancel) {
                ({ nodes, texts, lines } = putBack(state, move.origins));
            } else if (changed) {
                for (const parent of move.parents) {
                    const group = nodes[parent.id];
                    if (!group || group.collapsed) {
                        continue;
                    }
                    const frame = groupFrame(parent.members.flatMap((id) => boundsOfElement(id, nodes, texts, lines)));
                    const rect = frame === null ? null : unionOf([group, frame]);
                    if (rect !== null) {
                        if (nodes === state.nodes) {
                            nodes = { ...state.nodes };
                        }
                        nodes[parent.id] = { ...group, ...rect };
                    }
                }
            }
            set({
                nodes,
                texts,
                lines,
                gapMove: null,
                gesturing: false,
                ...(!cancel && changed ? { past: pushed(state.past, move.snapshot), future: [] } : {})
            });
        },
        heldNodeIds() {
            const state = get();
            const { gesturing, resizing, gapMove } = state;
            if (gapMove !== null) {
                return [...new Set([...Object.keys(gapMove.origins), ...gapMove.parents.map((parent) => parent.id), ...gapMove.fixed])];
            }
            if (!gesturing && resizing === null) {
                return [];
            }
            const held = gesturing ? placedBy(state) : [];
            return resizing === null ? held : [...held, resizing];
        },
        toggleLock(key) {
            set((s) => ({ locks: { ...s.locks, [key]: !s.locks[key] } }));
        }
    };
}
