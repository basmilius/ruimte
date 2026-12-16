import { ActionRefusal, type ActionHandlers, type ActionInput, type ActionOutput } from '@ruimte/actions';
import {
    contentRect,
    isCanvasView,
    withItemsOnView,
    type EdgeKindCounts,
    type ItemsMoveEffects,
    type ItemsMoveTarget,
    type ProjectCanvasView,
    type ProjectDocument,
    type ProjectView
} from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { unknownCanvas } from '@/actions/action-reach';
import type { WholeChange, WholeSaveBlock, WholeSaveOutcome } from '@/clients/project/project-client';
import { liveCanvas } from '@/state/canvas';
import { nextId } from '@/state/canvas-model';
import type { DocumentState } from '@/state/document';
import { CROSS_MOVE_REFUSED, weighItemsMove, type CrossMove, type MovedItems } from '@/state/moved-items';

/* The project client as a move of items needs it: every edit on the file first, then this change alone, whole or not at all. */
export interface WholeSaving {
    flush(): Promise<void>;
    wholeSaveBlock(): WholeSaveBlock | null;
    saveWhole(change: WholeChange): Promise<WholeSaveOutcome>;
}

type MoveInput = ActionInput<'canvas.moveToView'>;

/* A move weighed on the views as they stand: where from, where to, what goes and what a person is told first. */
export interface WeighedMove {
    source: ProjectCanvasView;
    targetName: string;
    target: ItemsMoveTarget;
    movedIds: string[];
    droppedEdges: EdgeKindCounts;
    title: string;
    consequences: string[];
    /* The translation that puts the top left corner of what moves on the point asked for, when one was. */
    offset: { x: number; y: number } | undefined;
    /* Whether each canvas was in the shared file, which an undo holds the project to. */
    shared: { source: boolean; target: boolean };
}

function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

/* What each kind of cut line takes from an agent, since that differs. */
function edgeConsequences(counts: EdgeKindCounts): string[] {
    return [
        ...(counts.context > 0
            ? [`${plural(counts.context, 'context line', 'context lines')} to what stays will be removed: an agent no longer reads the other end.`]
            : []),
        ...(counts.target > 0
            ? [`${plural(counts.target, 'target line', 'target lines')} to what stays will be removed: an agent no longer operates that page or device.`]
            : []),
        ...(counts.origin > 0
            ? [`${plural(counts.origin, 'origin line', 'origin lines')} to what stays will be removed: only the drawing goes, the tasks run on.`]
            : []),
        ...(counts.other > 0 ? [`${plural(counts.other, 'other line', 'other lines')} to what stays will be removed.`] : [])
    ];
}

/* The effects of a move in the words of an action, the ones a dialog words in the person's language (`canvas/move-to.ts`). */
function consequencesOf({ cutLines, sharing, designFolders }: ItemsMoveEffects): string[] {
    return [
        ...edgeConsequences(cutLines),
        ...(sharing === 'private' ? ['The moved items leave the shared project file, so your teammates no longer see them.'] : []),
        ...(sharing === 'shared' ? ['The moved items go into the shared project file, which your team commits.'] : []),
        ...designFolders.map(({ design, from, to }) => `The folder of the design “${design}” moves from ${from} to ${to}.`)
    ];
}

function canvasIn(views: readonly ProjectView[], viewId: string): ProjectCanvasView | null {
    const view = views.find((candidate) => candidate.id === viewId);

    return view && isCanvasView(view) ? view : null;
}

/* The move as the project stands now, or the refusal that says why it cannot be made. A node that runs on another machine never goes into the shared file. */
function weighMove(document: StoreApi<DocumentState>, input: MoveInput, newId: string): WeighedMove {
    const state = document.getState();
    const views = state.exportViews();
    const source = canvasIn(views, input.viewId);

    if (source === null) {
        throw unknownCanvas(input.viewId);
    }

    if (source.hidden === true) {
        throw new ActionRefusal('hidden-view', `“${source.name}” is hidden; nothing moves off it.`);
    }

    let target: ItemsMoveTarget;
    let targetName: string;

    if (input.targetViewId !== null) {
        const there = canvasIn(views, input.targetViewId);

        if (there === null) {
            throw unknownCanvas(input.targetViewId);
        }

        if (there.hidden === true) {
            throw new ActionRefusal('hidden-view', `“${there.name}” is hidden; nothing moves onto it.`);
        }

        if (there.id === source.id) {
            throw new ActionRefusal('same-view', `These items are already on “${source.name}”.`);
        }

        target = { viewId: there.id };
        targetName = there.name;
    } else {
        targetName = (input.newViewName ?? '').trim();
        target = { newCanvas: { id: newId, name: targetName } };
    }

    const weighed = weighItemsMove(views, state.shared, source.id, input.ids, target);

    if (weighed === null) {
        throw new ActionRefusal('unknown-item', `Some of these items are no longer on “${source.name}”.`);
    }

    const { move, effects, shared } = weighed;
    // The move named this canvas itself, so it is among the views it made.
    const landed = canvasIn(move.views, move.targetViewId)!;
    const moved = new Set(move.nodeIds);
    const movedNodes = landed.nodes.filter((node) => moved.has(node.id));
    const remote = movedNodes.find((node) => node.machine !== undefined);

    if (shared.target && remote !== undefined) {
        throw new ActionRefusal(
            'remote-node-shared',
            `“${remote.title}” runs on another machine, so it cannot go onto the shared canvas “${targetName}”; that machine's binding stays out of the shared file.`
        );
    }

    // Every moved item stands on the target shifted by the move's own offset, so its frame there says where it stood.
    const going = new Set([...move.textIds, ...move.lineIds]);

    const frame = contentRect({
        nodes: movedNodes,
        texts: landed.texts.filter((text) => going.has(text.id)),
        lines: (landed.lines ?? []).filter((line) => going.has(line.id))
    });

    const at = input.at ?? null;
    const count = move.nodeIds.length + move.textIds.length + move.lineIds.length;
    const only = count === 1 && move.nodeIds.length === 1 ? movedNodes[0] : undefined;
    const what = only !== undefined ? `“${only.title}”` : plural(count, 'item', 'items');
    const where = 'newCanvas' in target ? `a new canvas “${targetName}”` : `“${targetName}”`;

    return {
        source,
        targetName,
        target,
        movedIds: [...move.nodeIds, ...move.textIds, ...move.lineIds],
        droppedEdges: effects.cutLines,
        title: `Move ${what} to ${where}?`,
        consequences: consequencesOf(effects),
        offset: at === null || frame === null ? undefined : { x: at.x - frame.x + move.offset.x, y: at.y - frame.y + move.offset.y },
        shared
    };
}

/* Whether a document read from the file holds the move: every moved item on the target and none left on the source. */
function holdsMove(document: ProjectDocument, from: string, to: string, moved: MovedItems): boolean {
    const there = canvasIn(document.views, to);
    const here = canvasIn(document.views, from);

    if (there === null) {
        return false;
    }

    const ids = (view: ProjectCanvasView | null): Set<string> =>
        new Set(view === null ? [] : [...view.nodes, ...view.texts, ...(view.lines ?? [])].map((item) => item.id));

    const onTarget = ids(there);
    const onSource = ids(here);

    return [...moved.nodeIds, ...moved.textIds, ...moved.lineIds].every((id) => onTarget.has(id) && !onSource.has(id));
}

function blockRefusal(block: WholeSaveBlock): ActionRefusal {
    switch (block) {
        case 'closed':
            return new ActionRefusal('project-closed', 'The project is not open here any more.');
        case 'conflict':
            return new ActionRefusal('project-conflict', 'The project has a conflict to settle first; nothing moved.');
        case 'offline':
            return new ActionRefusal('offline', 'The machine cannot be reached, so nothing moved. Try again once it is back.');
        case 'unsaved':
            return new ActionRefusal('project-unsaved', 'Other changes are still on their way to the project file; nothing moved. Try again in a moment.');
    }
}

function outcomeRefusal(outcome: Exclude<WholeSaveOutcome, { status: 'saved' }>, doing: string): ActionRefusal {
    switch (outcome.status) {
        case 'conflict':
            return new ActionRefusal('consequences-changed', `Another change reached the project first; Ruimte took it in, so ${doing} is weighed again.`);
        case 'offline':
            return new ActionRefusal('offline', `The machine cannot be reached, so ${doing} did not happen.`);
        case 'unknown':
            return new ActionRefusal(
                'move-unconfirmed',
                `The machine did not answer. Once it is back, Ruimte checks whether ${doing} was saved, and takes it back if it was not.`
            );
        case 'refused':
            return new ActionRefusal(outcome.code, outcome.message);
    }
}

/* Waits for every edit to reach the file, then answers whether this change may go alone. */
async function readyForWhole(saving: WholeSaving): Promise<void> {
    try {
        await saving.flush();
    } catch (error) {
        throw new ActionRefusal('project-unsaved', error instanceof Error ? error.message : 'The project could not be saved.');
    }

    const block = saving.wholeSaveBlock();

    if (block !== null) {
        throw blockRefusal(block);
    }
}

/* Saves a move that stands on screen, whole. One that does not land goes back off the screen and is refused. */
async function saveMove(document: StoreApi<DocumentState>, saving: WholeSaving, moved: MovedItems, doing: string): Promise<void> {
    const outcome = await saving.saveWhole({
        landed: (file) => holdsMove(file, moved.sourceViewId, moved.targetViewId, moved),
        undo: () => document.getState().restoreMovedItems(moved).restored
    });

    if (outcome.status !== 'saved') {
        throw outcomeRefusal(outcome, doing);
    }
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((entry, i) => entry === right[i]);
}

/* The moves between canvases as the undo and redo keys reach them, and what every action that makes one runs. */
export interface CrossMoveSteps {
    /* Waits for every edit to reach the file, and refuses while a move cannot be saved alone. */
    ready(): Promise<void>;
    /*
     * Gives both canvases of a move just made on screen the step for it and saves the move, whole. Answers
     * the id of the move; a move whose save did not land is taken back off the screen, loses its step and is refused.
     */
    land(moved: MovedItems, about: Pick<CrossMove, 'targetName' | 'shared'>): Promise<string>;
    /* Takes back the move this canvas has on top of its history. False when its next step is no move, which is then the canvas's own. */
    undoOn(viewId: string): Promise<boolean>;
    /* Makes again the move this canvas has next in its future. False when its next step is no move. */
    redoOn(viewId: string): Promise<boolean>;
    /* Takes back one move by its id, as its step on top of a history would. */
    takeBack(id: string): Promise<void>;
}

/* A way back or again that can never work any more: what it touched changed, or nobody knows whether it was saved. */
function isLost(error: unknown): boolean {
    return error instanceof ActionRefusal && (error.code === 'stale-undo' || error.code === 'stale-redo' || error.code === 'move-unconfirmed');
}

/*
 * One step of history for a move, shared by both its canvases. The undo key on either runs the move's
 * aimed way back and the redo key makes the move again, each saved whole like the move itself. A canvas
 * that stood in no cell holds no step; once its history is empty its undo key takes the newest move
 * noted for it, which is the right order since every step it has is newer than that move. A move that
 * went stale leaves both histories with its refusal, so the key does not stop on it twice.
 */
export function crossMoveSteps(document: StoreApi<DocumentState>, saving: WholeSaving): CrossMoveSteps {
    /* The moves on their way to the file, so a second press of the key does not run one twice. */
    const running = new Set<string>();
    const known = (id: string): CrossMove | undefined => document.getState().crossMoves.find((move) => move.id === id);

    const run = async (move: CrossMove, way: (move: CrossMove) => Promise<void>): Promise<void> => {
        if (running.has(move.id)) {
            return;
        }

        running.add(move.id);

        try {
            await way(move);
        } catch (error) {
            if (isLost(error)) {
                document.getState().forgetCrossMove(move.id);
            }

            throw error instanceof ActionRefusal ? new ActionRefusal(error.code, error.message, CROSS_MOVE_REFUSED) : error;
        } finally {
            running.delete(move.id);
        }
    };

    const back = async (move: CrossMove): Promise<void> => {
        await undoMove(document, saving, move.moved, move);
        document.getState().noteCrossMoveUndone(move.id);
    };

    const again = async (move: CrossMove): Promise<void> => {
        const moved = await redoMove(document, saving, move);
        document.getState().noteCrossMove({ moved, targetName: move.targetName, shared: move.shared }, move.id);
    };

    /* The move a canvas has next in `past` or `future`; a step whose move is not known any more is let go of on the way. */
    const nextOn = (viewId: string, side: 'past' | 'future'): CrossMove | null => {
        for (let canvas = liveCanvas(viewId); canvas !== null && canvas.gapMove === null; canvas = liveCanvas(viewId)) {
            const step = side === 'past' ? canvas.past.at(-1) : canvas.future[0];

            if (step === undefined) {
                // Nothing left of its own to undo: the newest move made while it stood in no cell is next.
                return side === 'past' ? (document.getState().crossMoves.findLast((move) => !move.undone && move.unheld.includes(viewId)) ?? null) : null;
            }

            if (step.crossMove === undefined) {
                return null;
            }

            const move = known(step.crossMove);

            if (move !== undefined && move.undone === (side === 'future')) {
                return move;
            }

            document.getState().forgetCrossMove(step.crossMove);
        }

        return null;
    };

    return {
        ready: () => readyForWhole(saving),
        async land(moved, about) {
            // The step is there before the save goes out, so an edit made meanwhile is undone before the move.
            const id = document.getState().noteCrossMove({ moved, ...about });

            // Until the file has the move, the undo key leaves it alone.
            running.add(id);

            try {
                await saveMove(document, saving, moved, 'the move');
            } catch (error) {
                document.getState().forgetCrossMove(id);

                throw error;
            } finally {
                running.delete(id);
            }

            document.getState().noteCrossMoveLanded(id);

            return id;
        },
        async undoOn(viewId) {
            const move = nextOn(viewId, 'past');

            if (move === null) {
                return false;
            }

            await run(move, back);

            return true;
        },
        async redoOn(viewId) {
            const move = nextOn(viewId, 'future');

            if (move === null) {
                return false;
            }

            await run(move, again);

            return true;
        },
        async takeBack(id) {
            const move = known(id);

            if (move === undefined || move.undone) {
                throw new ActionRefusal('stale-undo', 'This move was taken back already, or can no longer be.');
            }

            await run(move, back);
        }
    };
}

/*
 * A person's move of what they picked on one canvas to another, or to a new one made in the same write.
 * Every edit reaches the file first, the consequences are weighed again on what it holds, and the move
 * counts only once the machine confirmed its save; otherwise the whole of it goes back off the screen.
 * The undo is aimed: it puts back only what the move touched, while that is still as the move left it.
 * It is the same step the undo key takes on either canvas, so a move is never taken back twice.
 */
export function moveItemsActions(move: ItemsMover): ActionHandlers<void> {
    return {
        'canvas.moveToView': async (input, { confirmed }) => {
            const made = await move(input, confirmed);

            if ('confirmation' in made) {
                return made;
            }

            const { moved, weighed } = made;

            const output: ActionOutput<'canvas.moveToView'> = {
                viewId: moved.sourceViewId,
                view: weighed.source.name,
                targetViewId: moved.targetViewId,
                target: weighed.targetName,
                created: moved.created,
                movedIds: weighed.movedIds,
                droppedEdges: weighed.droppedEdges
            };

            return { output, undo: made.undo };
        }
    };
}

/* A move that was made and saved, or the question a person answers first. */
type MadeMove = { confirmation: { title: string; consequences: string[] } } | { moved: MovedItems; weighed: WeighedMove; undo: () => Promise<void> };

/*
 * Makes a move between canvases for whichever action asks. `place` puts the weighed move on screen
 * where that action wants it; without one the items go where the move itself says.
 */
export type ItemsMover = (input: MoveInput, confirmed: boolean, place?: (weighed: WeighedMove) => MovedItems | null) => Promise<MadeMove>;

/*
 * The one way a move between canvases is made, whoever asks for it: weighed, asked about when it takes
 * something away, weighed again on what the file holds once every edit reached it, and saved whole.
 */
export function itemsMover(document: StoreApi<DocumentState>, steps: CrossMoveSteps): ItemsMover {
    /* What a person was asked about each move, so a confirm made on a project that moved on is asked again. */
    const asked = new Map<string, string[]>();

    return async (input, confirmed, place) => {
        const key = JSON.stringify(input);
        const newId = nextId('view');
        const question = weighMove(document, input, newId);

        if (!confirmed && question.consequences.length > 0) {
            asked.set(key, question.consequences);

            return { confirmation: { title: question.title, consequences: question.consequences } };
        }

        const told = confirmed ? (asked.get(key) ?? question.consequences) : [];
        asked.delete(key);
        await steps.ready();
        const weighed = weighMove(document, input, newId);

        if (!sameList(told, weighed.consequences)) {
            throw new ActionRefusal('consequences-changed', 'The project changed while you decided, so what this move changes is different now.');
        }

        const moved = place === undefined ? document.getState().moveItemsToView(weighed.source.id, input.ids, weighed.target, weighed.offset) : place(weighed);

        if (moved === null) {
            throw new ActionRefusal('move-failed', `Ruimte could not move these items to “${weighed.targetName}”.`);
        }

        const id = await steps.land(moved, { targetName: weighed.targetName, shared: weighed.shared });

        return { moved, weighed, undo: () => steps.takeBack(id) };
    };
}

/*
 * Puts back what a move took, saved whole like the move itself. A save that does not land moves the
 * items again, the way they went, so the screen never holds an undo the file does not.
 */
async function undoMove(
    document: StoreApi<DocumentState>,
    saving: WholeSaving,
    moved: MovedItems,
    { targetName, shared }: Pick<CrossMove, 'targetName' | 'shared'>
): Promise<void> {
    await readyForWhole(saving);
    // Putting items back on a canvas shared since would hand them to the team, which nobody confirmed.
    const sharedNow = document.getState().shared;

    if (sharedNow.includes(moved.sourceViewId) !== shared.source || sharedNow.includes(moved.targetViewId) !== shared.target) {
        throw new ActionRefusal('stale-undo', 'One of the two canvases was shared or made private after the move. The move stays as it is.');
    }

    const back = document.getState().restoreMovedItems(moved);

    if (!back.restored) {
        throw new ActionRefusal('stale-undo', `${back.reason} The move stays as it is.`);
    }

    const ids = [...moved.nodeIds, ...moved.textIds, ...moved.lineIds];

    const outcome = await saving.saveWhole({
        landed: (file) => holdsMove(file, moved.targetViewId, moved.sourceViewId, moved),
        undo: () => {
            const targetStands = document.getState().views.some((view) => view.id === moved.targetViewId);
            const target: ItemsMoveTarget = targetStands ? { viewId: moved.targetViewId } : { newCanvas: { id: moved.targetViewId, name: targetName } };

            return document.getState().moveItemsToView(moved.sourceViewId, ids, target, moved.offset) !== null;
        }
    });

    if (outcome.status !== 'saved') {
        throw outcomeRefusal(outcome, 'the undo');
    }
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
    const held = new Set(right);

    return left.length === right.length && left.every((id) => held.has(id));
}

/*
 * Makes a move again that was taken back, saved whole like the move itself. A person agreed to what the
 * move took along and cut then; a project in which it would now take or cut anything else is a new
 * move to ask about, never one a key makes.
 */
async function redoMove(document: StoreApi<DocumentState>, saving: WholeSaving, { moved, targetName, shared }: CrossMove): Promise<MovedItems> {
    await readyForWhole(saving);
    const state = document.getState();
    const stale = (reason: string): ActionRefusal => new ActionRefusal('stale-redo', `${reason} The move is not made again.`);

    if (state.shared.includes(moved.sourceViewId) !== shared.source || state.shared.includes(moved.targetViewId) !== shared.target) {
        throw stale('One of the two canvases was shared or made private after the move.');
    }

    const views = state.exportViews();
    const stands = views.some((view) => view.id === moved.targetViewId);

    // The way back took away a canvas the move had made; any other target that is gone was deleted since.
    if (!stands && !moved.created) {
        throw stale('The canvas the items went to is gone.');
    }

    const target: ItemsMoveTarget = stands ? { viewId: moved.targetViewId } : { newCanvas: { id: moved.targetViewId, name: targetName } };
    const ids = [...moved.nodeIds, ...moved.textIds, ...moved.lineIds];
    const weighed = withItemsOnView(views, moved.sourceViewId, ids, target, moved.offset);

    if (weighed === null) {
        throw stale('Some of the items are no longer on the canvas they came from.');
    }

    const cut = (edges: readonly { id: string }[]): string[] => edges.map((edge) => edge.id);

    if (!sameIds([...weighed.nodeIds, ...weighed.textIds, ...weighed.lineIds], ids) || !sameIds(cut(weighed.droppedEdges), cut(moved.droppedEdges))) {
        throw stale('What the move takes along or cuts changed since.');
    }

    const again = state.moveItemsToView(moved.sourceViewId, ids, target, moved.offset);

    if (again === null) {
        throw new ActionRefusal('move-failed', `Ruimte could not move these items to “${targetName}” again.`);
    }

    await saveMove(document, saving, again, 'the redo');

    return again;
}
