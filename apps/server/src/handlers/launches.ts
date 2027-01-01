import type { Area } from '../area.ts';
import type { Dispatcher } from '../dispatcher.ts';
import type { LaunchApprovalRequests } from '../launches/approval-requests.ts';
import type { BeforeStartLaunches } from '../launches/before-start.ts';
import type { LaunchRunner } from '../launches/runner.ts';
import type { LaunchStore } from '../launches/store.ts';

interface LaunchesDeps {
    store: LaunchStore;
    runner: LaunchRunner;
    approvals: Pick<LaunchApprovalRequests, 'list' | 'approve' | 'decline' | 'subscribe'>;
    beforeStart: Pick<BeforeStartLaunches, 'close' | 'choiceChanged'>;
}

/*
 * Every request here comes from a client, so it speaks for a person: a start may approve, a stop may force, and any
 * client the machine let in may answer a card.
 */
export function launchesArea(deps: LaunchesDeps): Area {
    const { store, runner, approvals, beforeStart } = deps;

    return {
        name: 'launches',
        sources: [store, runner, approvals],
        handlers: (dispatcher) => registerRequests(dispatcher, deps),
        stop: [
            { phase: 'halt', label: 'Stopping the worktree preparation', run: () => beforeStart.close() },
            { phase: 'end', label: 'Closing launches', run: () => runner.close() },
            { phase: 'end', label: 'Closing launch files', run: () => store.closeAll() }
        ]
    };
}

function registerRequests(dispatcher: Dispatcher, { store, runner, approvals, beforeStart }: LaunchesDeps): void {
    dispatcher.register('launches.read', (payload) => store.read(payload.projectId));

    dispatcher.register('launches.save', async (payload) => ({
        rev: await store.save(payload.projectId, payload.baseRev, payload.launches, payload.imported)
    }));

    dispatcher.register('launches.detect', async (payload) => ({ suggestions: await store.detect(payload.projectId, payload.sources) }));

    dispatcher.register('launches.afterSettle', async (payload) => {
        await store.chooseAfterSettle(payload.projectId, payload.launchId);
        return {};
    });

    dispatcher.register('launches.sourceWaiting', async (payload) => ({
        launches: await store.sourceWaiting(payload.projectId, payload.extension, payload.source)
    }));

    dispatcher.register('launches.approveSource', async (payload) => ({
        changed: await store.approveSource(payload.projectId, payload.extension, payload.source, payload.launches)
    }));
    dispatcher.register('launch.beforeStart', async (payload) => {
        await store.chooseBeforeStart(payload.projectId, payload.launchId);
        beforeStart.choiceChanged(payload.projectId);

        return {};
    });

    dispatcher.register('launch.start', (payload) =>
        runner.start(payload.projectId, payload.launchId, { actor: 'person', approve: payload.approve, replace: payload.replace })
    );

    dispatcher.register('launch.restart', (payload) =>
        runner.restart(payload.projectId, payload.launchId, { actor: 'person', approve: payload.approve, replace: payload.replace })
    );

    dispatcher.register('launch.stop', async (payload) => {
        await runner.stop(payload.projectId, payload.launchId, { force: payload.force, worktree: payload.worktree });
        return {};
    });

    dispatcher.register('launch.list', () => ({
        launches: runner.listPerLaunch(),
        worktrees: runner.list().filter((status) => status.worktree !== undefined)
    }));

    dispatcher.register('launch.approveWorktrees', async (payload) => {
        await store.approveWorktrees(payload.projectId, payload.launchId);

        return {};
    });

    dispatcher.register('launch.approvals', () => ({ approvals: approvals.list() }));

    dispatcher.register('launch.approve', ({ requestId }) => approvals.approve(requestId));

    dispatcher.register('launch.decline', ({ requestId }) => ({ accepted: approvals.decline(requestId) }));
}
