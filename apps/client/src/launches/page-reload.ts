import { unreachableAddress } from '@/browser/unreachable';
import { browserRegistry, useBrowser } from '@/clients/browser/registry';
import { originOf } from '@/launches/page-launch';
import { useLaunches } from '@/launches/state';
import { isOfEndpoint, splitKey } from '@/state/keys';
import { browserClientFor } from '@/workspace/connections';

function reloadPagesAt(endpointId: string, origin: string): void {
    for (const [key, page] of Object.entries(useBrowser.getState().byKey)) {
        const address = isOfEndpoint(key, endpointId) ? unreachableAddress(endpointId, page) : null;

        if (address === null || originOf(address) !== origin) {
            continue;
        }

        if (browserRegistry.has(key)) {
            browserRegistry.reload(key, true);
        } else {
            browserClientFor(endpointId)?.navigate(splitKey(key).id, address);
        }
    }
}

/*
 * A page that found no server loads again once a launch at its address runs. Only the change to running
 * does it, so a page that still fails after that waits for a person.
 */
export function startPageReload(): () => void {
    return useLaunches.subscribe((state, before) => {
        reloadStarted(state.statuses, before.statuses);
        reloadStarted(state.worktreeRuns, before.worktreeRuns);
    });
}

type Runs = ReturnType<typeof useLaunches.getState>['statuses'];

function reloadStarted(now: Runs, before: Runs): void {
    for (const [key, runs] of Object.entries(now)) {
        const previous = before[key];

        if (runs === previous) {
            continue;
        }

        for (const [run, status] of Object.entries(runs)) {
            const last = previous?.[run];
            const origin = status.state === 'running' && status.url !== null ? originOf(status.url) : null;

            if (origin !== null && (last?.state !== 'running' || last.startedAt !== status.startedAt)) {
                reloadPagesAt(splitKey(key).endpointId, origin);
            }
        }
    }
}
