import { routineActions } from '../actions/routine-actions.ts';
import { openerOf } from '../opener.ts';
import { agentRoutines, type RoutineAgentHost } from '../routines/agent-host.ts';
import { routineToolkit } from '../tools/routine-tools.ts';
import { defineAgentFeature } from './feature.ts';

declare module '../agent-calls/host.ts' {
    interface AgentHost {
        /* The routines of the caller's project as an agent may reach them; absent on a host that keeps none. */
        routines?: RoutineAgentHost;
    }
}

export const routineFeature = defineAgentFeature({
    name: 'routine',
    toolkit: routineToolkit,
    actions: routineActions,
    host: ({ routines, store, later }) => ({
        routines: agentRoutines(routines.routines, async (caller) => {
            const opener = openerOf(caller);

            if (opener.kind !== 'extension') {
                return store.index.titleFor(caller);
            }

            return (await later.extensions().host.list()).find(({ manifest }) => manifest.id === opener.id)?.manifest.name ?? opener.id;
        })
    })
});
