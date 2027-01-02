import { EMPTY_DRAFT, writeDraft } from '@adecore/agents-react/chat';
import { messageOf } from '@adecore/ui';
import { isShownCanvasView, type Routine, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import i18next from 'i18next';
import { createNodeAction, createViewAction } from '@/action-port/person-actions';
import { showView } from '@/project/views';
import { refreshRoutines } from '@/routines/routine-list';
import { canvasSettled } from '@/state/canvas';
import { useDocument } from '@/state/document';
import { markFailureSeen } from '@/state/routine-failures';
import { useToasts } from '@/state/toasts';
import { machineTransport } from '@/transport';

function failed(e: unknown): void {
    useToasts.getState().show({ kind: 'error', title: messageOf(e, i18next.t('routines:actions.failed')) });
}

/* Why nothing started. An approved routine is held only by the launch it starts, which has an approval of its own. */
function notStartedWords({ routine, approved }: RoutineEntry, outcome: 'held' | 'busy'): string {
    const launch = routine.kind === 'launch';

    if (outcome === 'held') {
        return i18next.t(launch && approved ? 'routines:actions.launchHeld' : 'routines:actions.runHeld');
    }

    return i18next.t(launch ? 'routines:actions.launchBusy' : 'routines:actions.runBusy');
}

/* Starts a run now, the way the panel and the node both offer it. Resolves the run's id, or null when nothing started. */
export async function runRoutineNow(endpointId: string, entry: RoutineEntry): Promise<string | null> {
    try {
        const answer = await machineTransport(endpointId).request('routine.runNow', { projectId: entry.projectId, routineId: entry.routine.id });
        if (answer.outcome === 'started') {
            // Whoever runs it again knows that it failed.
            markFailureSeen(endpointId, entry);
            refreshRoutines(endpointId);
            return answer.runId ?? null;
        }
        useToasts.getState().show({ kind: 'error', title: notStartedWords(entry, answer.outcome) });
    } catch (e) {
        failed(e);
    }
    return null;
}

/* Only for a machine that answers `routine.stop`. */
export async function stopRun(endpointId: string, { projectId, routineId, runId }: Pick<RoutineRun, 'projectId' | 'routineId' | 'runId'>): Promise<void> {
    try {
        await machineTransport(endpointId).request('routine.stop', { projectId, routineId, runId });
        refreshRoutines(endpointId);
    } catch (e) {
        failed(e);
    }
}

export function setRoutinePaused(endpointId: string, entry: RoutineEntry, paused: boolean): void {
    machineTransport(endpointId)
        .request(paused ? 'routine.pause' : 'routine.resume', { projectId: entry.projectId, routineId: entry.routine.id })
        .then(() => refreshRoutines(endpointId))
        .catch(failed);
}

function routineCanvasId(): string | null {
    const { views, activeViewId } = useDocument.getState();
    const canvases = views.filter(isShownCanvasView);
    return (canvases.find((view) => view.id === activeViewId) ?? canvases[0])?.id ?? null;
}

export async function showRoutineOnCanvas(entry: RoutineEntry): Promise<void> {
    const viewId = routineCanvasId();
    if (viewId === null) {
        return;
    }
    showView(viewId);
    if (!(await canvasSettled(viewId))) {
        return;
    }
    await createNodeAction('routine', { viewId, routine: entry.routine.id, title: entry.routine.title });
}

function fenced(text: string): string {
    return `\`\`\`\n${text}\n\`\`\``;
}

/* What a chat is asked about a run that failed, in the language of the person who sends it. */
export function fixPrompt(routine: Routine, run: RoutineRun, tail: string | null): string {
    const output = tail ?? run.error ?? null;

    return [
        i18next.t('routines:card.fixPrompt', { title: routine.title }),
        ...(routine.kind === 'command' ? [`${i18next.t('routines:card.fixCommand')}\n\n${fenced(routine.command)}`] : []),
        ...(output === null ? [] : [`${i18next.t('routines:card.fixOutput')}\n\n${fenced(output)}`])
    ].join('\n\n');
}

/* A chat of the open project about a run that failed. Written in its composer and never sent: the person picks the agent and sends it. */
export async function fixInChat(routine: Routine, run: RoutineRun, tail: string | null): Promise<void> {
    const viewId = await createViewAction('chat', { name: routine.title });

    if (viewId !== null) {
        writeDraft(viewId, { ...EMPTY_DRAFT, text: fixPrompt(routine, run, tail) });
    }
}
