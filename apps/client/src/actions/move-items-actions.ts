import { ActionRefusal, type ActionHandlers, type ActionInput, type ActionOutput } from '@ruimte/actions';
import {
    contentRect,
    edgeKindCounts,
    isCanvasView,
    withItemsOnView,
    type EdgeKindCounts,
    type ItemsMoveTarget,
    type ProjectCanvasView,
    type ProjectDocument,
    type ProjectView
} from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { unknownCanvas } from '@/actions/action-reach';
import type { WholeChange, WholeSaveBlock, WholeSaveOutcome } from '@/clients/project/project-client';
import { nextId } from '@/state/canvas-model';
import type { DocumentState } from '@/state/document';
import type { MovedItems } from '@/state/moved-items';

/* The project client as a move of items needs it: every edit on the file first, then this change alone, whole or not at all. */
export interface WholeSaving {
    flush(): Promise<void>;
    wholeSaveBlock(): WholeSaveBlock | null;
    saveWhole(change: WholeChange): Promise<WholeSaveOutcome>;
}

type MoveInput = ActionInput<'canvas.moveToView'>;

/* A move weighed on the views as they stand: where from, where to, what goes and what a person is told first. */
interface WeighedMove {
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

function canvasIn(views: readonly ProjectView[], viewId: string): ProjectCanvasView | null {
    const view = views.find((candidate) => candidate.id === viewId);
    return view && isCanvasView(view) ? view : null;
}

/*
 * The move as the project stands now, or the refusal that says why it cannot be made. A new canvas is
 * private, as every new view is; a node that runs on another machine never goes into the shared file.
 */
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
    const move = withItemsOnView(views, source.id, input.ids, target);
    if (move === null) {
        throw new ActionRefusal('unknown-item', `Some of these items are no longer on “${source.name}”.`);
    }
    const landed = canvasIn(move.views, move.targetViewId)!;
    const moved = new Set(move.nodeIds);
    const movedNodes = landed.nodes.filter((node) => moved.has(node.id));
    const sharedSource = state.shared.includes(source.id);
    const sharedTarget = 'viewId' in target && state.shared.includes(target.viewId);
    const remote = movedNodes.find((node) => node.machine !== undefined);
    if (sharedTarget && remote !== undefined) {
        throw new ActionRefusal(
            'remote-node-shared',
            `“${remote.title}” runs on another machine, so it cannot go onto the shared canvas “${targetName}”; that machine's binding stays out of the shared file.`
        );
    }
    const droppedEdges = edgeKindCounts(move.droppedEdges);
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
        droppedEdges,
        title: `Move ${what} to ${where}?`,
        consequences: [
            ...edgeConsequences(droppedEdges),
            ...(sharedSource && !sharedTarget ? ['The moved items leave the shared project file, so your teammates no longer see them.'] : []),
            ...(!sharedSource && sharedTarget ? ['The moved items go into the shared project file, which your team commits.'] : [])
        ],
        offset: at === null || frame === null ? undefined : { x: at.x - frame.x + move.offset.x, y: at.y - frame.y + move.offset.y },
        shared: { source: sharedSource, target: sharedTarget }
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

function sameList(left: readonly string[], right: readonly string[]): boolean {
    return left.length === right.length && left.every((entry, i) => entry === right[i]);
}

/*
 * A person's move of what they picked on one canvas to another, or to a new one made in the same write.
 * Every edit reaches the file first, the consequences are weighed again on what it holds, and the move
 * counts only once the machine confirmed its save; otherwise the whole of it goes back off the screen.
 * The undo is aimed: it puts back only what the move touched, while that is still as the move left it.
 */
export function moveItemsActions(document: StoreApi<DocumentState>, saving: WholeSaving): ActionHandlers<void> {
    /* What a person was asked about each move, so a confirm made on a project that moved on is asked again. */
    const asked = new Map<string, string[]>();
    return {
        'canvas.moveToView': async (input, { confirmed }) => {
            const key = JSON.stringify(input);
            const newId = nextId('view');
            const question = weighMove(document, input, newId);
            if (!confirmed && question.consequences.length > 0) {
                asked.set(key, question.consequences);
                return { confirmation: { title: question.title, consequences: question.consequences } };
            }
            const told = confirmed ? (asked.get(key) ?? question.consequences) : [];
            asked.delete(key);
            await readyForWhole(saving);
            const weighed = weighMove(document, input, newId);
            if (!sameList(told, weighed.consequences)) {
                throw new ActionRefusal('consequences-changed', 'The project changed while you decided, so what this move changes is different now.');
            }
            const moved = document.getState().moveItemsToView(weighed.source.id, input.ids, weighed.target, weighed.offset);
            if (moved === null) {
                throw new ActionRefusal('move-failed', `Ruimte could not move these items to “${weighed.targetName}”.`);
            }
            const outcome = await saving.saveWhole({
                landed: (file) => holdsMove(file, moved.sourceViewId, moved.targetViewId, moved),
                undo: () => document.getState().restoreMovedItems(moved).restored
            });
            if (outcome.status !== 'saved') {
                throw outcomeRefusal(outcome, 'the move');
            }
            const output: ActionOutput<'canvas.moveToView'> = {
                viewId: moved.sourceViewId,
                view: weighed.source.name,
                targetViewId: moved.targetViewId,
                target: weighed.targetName,
                created: moved.created,
                movedIds: weighed.movedIds,
                droppedEdges: weighed.droppedEdges
            };
            return { output, undo: () => undoMove(document, saving, moved, weighed) };
        }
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
    { targetName, shared }: Pick<WeighedMove, 'targetName' | 'shared'>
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
