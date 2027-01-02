import type { AgentStatus, RoutineEntry, RoutineRun, RoutineRunState } from '@ruimte/contracts';
import type { NodeStop } from '@/state/node-stop';
import { lastFailure, seesFailure, type SeenFailures } from '@/state/routine-failures';
import type { SidebarNode } from '@/surface/sidebar-rows';
import { agentNode, type AgentStores } from './agent-node';

const LIVE: Partial<Record<RoutineRunState, AgentStatus>> = { starting: 'running', running: 'running', 'needs-you': 'needs-you', limit: 'idle' };

/* The run of a routine a person still has something to do with: the one that goes on, else its last failure while nobody looked at it. */
function openRun(entry: RoutineEntry, seen: SeenFailures): RoutineRun | null {
    const live = entry.runs.find((run) => LIVE[run.state] !== undefined);

    if (live !== undefined) {
        return live;
    }

    return seesFailure(entry, seen) ? null : lastFailure(entry);
}

function stopOf(run: RoutineRun): NodeStop | null {
    if (run.state === 'failed') {
        return { state: 'failed', kind: 'error', at: run.endedAt ?? run.at };
    }

    // The machine calls a run limited only while it takes the run up again by itself.
    return run.state === 'limit' ? { state: 'paused', limit: { kind: 'usage', resetsAt: run.limitUntil }, resumeAt: run.limitUntil } : null;
}

/*
 * The routine runs of one project as rows beside its agents. A run's chat is a hidden agent, so no view lists it.
 * `seen` is what this person looked at on that machine.
 */
export function routineRuns(entries: readonly RoutineEntry[], projectId: string, endpointId: string, seen: SeenFailures, stores: AgentStores): SidebarNode[] {
    return entries.flatMap((entry) => {
        const run = entry.projectId === projectId ? openRun(entry, seen) : null;

        if (run === null) {
            return [];
        }

        const { routine } = entry;
        const status = LIVE[run.state] ?? 'idle';

        return [
            {
                ...agentNode(
                    {
                        id: run.chatId ?? run.runId,
                        title: routine.title,
                        kind: run.chatId === undefined ? 'terminal' : 'chat',
                        provider: routine.kind === 'agent' ? routine.provider : null
                    },
                    { status, stop: stopOf(run), work: status === 'running' ? 'turn' : null },
                    stores,
                    endpointId
                ),
                run: { projectId, routineId: routine.id, runId: run.runId, answers: run.chatId !== undefined, error: run.error ?? null }
            }
        ];
    });
}
