import type { ProjectReferablesResult } from '@ruimte/contracts';
import { create } from 'zustand';
import { useServers } from '@/state/server';
import { orNull, readOnEveryOpen, type Transport } from '@/transport-api/transport';

type ReachedProjects = ProjectReferablesResult['projects'];

const NONE: ReachedProjects = [];

/* The other open projects of each machine, as far as a `#` may point at them. */
export const useReachedReferables = create<{ byEndpoint: Readonly<Record<string, ReachedProjects>> }>(() => ({ byEndpoint: {} }));

function remember(endpointId: string, projects: ReachedProjects): void {
    const held = useReachedReferables.getState().byEndpoint[endpointId] ?? NONE;

    // Every row of every chat on the machine reads this list, so an answer that says the same leaves them the array they hold.
    if (JSON.stringify(held) === JSON.stringify(projects)) {
        return;
    }

    useReachedReferables.setState((state) => ({ byEndpoint: { ...state.byEndpoint, [endpointId]: projects } }));
}

/* The other open projects while the machine lets agents reach them; empty until it answered and while it does not. */
export function useReachedProjects(endpointId: string): ReachedProjects {
    return useReachedReferables((s) => s.byEndpoint[endpointId] ?? NONE);
}

/*
 * One machine's other open projects, asked on every fresh link, whenever it announces a change to one of
 * them and when the switch that lets agents reach them turns. Once per machine and never per chat: a row
 * that asked for itself had every row of every chat draw again on each answer. `answers` says whether the
 * machine knows the request.
 */
export function watchReachedProjects(endpointId: string, transport: Transport, answers: () => boolean): () => void {
    let generation = 0;

    const reaches = (): boolean => useServers.getState().byEndpoint[endpointId]?.reachOpenProjects === true;

    const refresh = (): void => {
        const current = ++generation;

        if (!reaches() || !answers()) {
            remember(endpointId, NONE);

            return;
        }

        void orNull('project.referables', transport.request('project.referables', {})).then((result) => {
            if (current === generation) {
                remember(endpointId, result?.projects ?? NONE);
            }
        });
    };

    let reached = reaches();
    const offStatus = readOnEveryOpen(transport, refresh);
    const offSummary = transport.on('project.summary', refresh);

    const offSwitch = useServers.subscribe(() => {
        if (reaches() !== reached) {
            reached = !reached;
            refresh();
        }
    });

    return () => {
        generation++;
        offStatus();
        offSummary();
        offSwitch();
        remember(endpointId, NONE);
    };
}
