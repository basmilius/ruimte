import type { RequestType } from '@ruimte/contracts';
import type { IncompleteSource } from '@/sidebar/IncompleteSources';
import { useEndpoints } from '@/state/endpoints';
import { listedEndpoints } from '@/state/local-machine';
import { machineAnswers } from '@/transport/features';
import { useConnections } from '@/transport/status';
import { isAway } from './first-try';

interface ListRow {
    status: 'loading' | 'ready' | 'failed';
}

interface MachineLists<Row extends ListRow> {
    /* The machines that answer now, whose lists the caller keeps read. */
    answering: string[];

    /* The lists that are in, of a machine whose link only blinked as well. */
    ready: (Row & { status: 'ready'; endpointId: string })[];

    /* Nothing is in yet, and something may still come. */
    loading: boolean;

    /* The machines whose list is not among these, with why. */
    missing: IncompleteSource[];
}

/* One list of every machine, for what stands beside the page of Home. `rowOf` finds what was read of a machine, and `feature` is the request that reads it. */
export function useMachineLists<Row extends ListRow>(feature: RequestType, rowOf: (endpointId: string) => Row | undefined): MachineLists<Row> {
    const endpoints = listedEndpoints(useEndpoints((state) => state.endpoints));
    const connections = useConnections();
    const lists: MachineLists<Row> = { answering: [], ready: [], loading: false, missing: [] };
    let waiting = false;

    for (const { id, label } of endpoints) {
        const link = connections[id];
        const row = rowOf(id);

        if (isAway(link)) {
            lists.missing.push({ label, endpointId: id, state: 'offline' });
            continue;
        }

        if (link?.status === 'open') {
            if (!machineAnswers(link, feature)) {
                lists.missing.push({ label, endpointId: id, state: 'outdated' });
                continue;
            }

            lists.answering.push(id);
        }

        if (row?.status === 'ready') {
            lists.ready.push({ ...row, status: 'ready', endpointId: id });
        } else if (row?.status === 'failed') {
            lists.missing.push({ label, endpointId: id, state: 'failed' });
        } else {
            waiting = true;
        }
    }

    return { ...lists, loading: waiting && lists.ready.length === 0 };
}

/* Whether any machine of this client answers a request, also while its link is down. */
export function useSomeMachineAnswers(feature: RequestType): boolean {
    const endpoints = listedEndpoints(useEndpoints((state) => state.endpoints));
    const connections = useConnections();

    return endpoints.some(({ id }) => machineAnswers(connections[id], feature));
}
