import { checkCwd } from '../agent-calls/project-paths.ts';
import { errorText } from '../error-text.ts';
import { GitError, pathInRepo } from '../git/run.ts';
import { AfterSettleLaunches } from '../launches/after-settle.ts';
import type { LaunchHost } from '../launches/agent-host.ts';
import { agentLaunches } from '../launches/agent-host.ts';
import { LaunchApprovalRequests } from '../launches/approval-requests.ts';
import { BeforeStartLaunches } from '../launches/before-start.ts';
import { LaunchRunner, realClock } from '../launches/runner.ts';
import { managerSessions } from '../launches/sessions.ts';
import { LaunchStore } from '../launches/store.ts';
import { foregroundGroup } from '../processes/foreground.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { SecretStore } from '../secrets/secret-store.ts';
import type { AgentWorkBundle } from './agent-work.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';
import type { DaemonBundles } from './bundles.ts';
import type { Later } from './later.ts';

/* A project's launches and the secrets they start with. */
export interface LaunchesBundle {
    store: LaunchStore;
    runner: LaunchRunner;
    /* The cards in which a held start asks a person to approve the launch. */
    approvals: LaunchApprovalRequests;
    /* The values bound to launch variables, which only a launch's process gets. */
    secretStore: SecretStore;
    agentHost: LaunchHost;
    /* The one launch a person chose to run after a worktree chat settles. */
    afterSettle: AfterSettleLaunches;
    /* The one launch a person chose to prepare a new worktree before the first chat in it starts. */
    beforeStart: BeforeStartLaunches;
}

interface LaunchesInput {
    home: string;
    stores: AgentStores;
    agents: AgentsBundle;
    work: AgentWorkBundle;
    projects: ProjectStore;
    later: Later<Pick<DaemonBundles, 'git'>>;
}

export function wireLaunches({ home, stores, agents, work, projects, later }: LaunchesInput): LaunchesBundle {
    const { sessions, chats } = agents;
    const secretStore = new SecretStore(home);
    const store = new LaunchStore({
        projects: { folderOf: (projectId) => projects.index.folderOf(projectId), worktreePaths: (folder) => later.git().checkouts.paths(folder) },
        approvals: stores.commandApprovals,
        secrets: secretStore,
        afterSettle: work.afterSettleStore,
        beforeStart: work.beforeStartStore
    });
    const approvals = new LaunchApprovalRequests({
        launches: store,
        projects: { holdersOf: (projectId) => projects.holdersOf(projectId), isClosing: (projectId) => projects.isClosing(projectId) },
        // The runner is made below with these cards; a yes only reaches it once a client answers one.
        starts: {
            start: (projectId, launchId, options) => runner.start(projectId, launchId, options),
            restart: (projectId, launchId, options) => runner.restart(projectId, launchId, options)
        },
        chats: { hold: (chatId, key) => void chats.holdForPerson(chatId, key), release: (chatId, key) => chats.releaseHold(chatId, key) },
        answered: (chatId, wake) =>
            void agents.outboxLink.oweAnswer(chatId, wake).catch((e: unknown) => console.error(`Owing the answer of a card failed: ${errorText(e)}`))
    });
    // An approval given anywhere (a person's save, an external client, an agent in Full access) takes its card down.
    store.subscribe('launch-approval-cards', (event) => {
        if (event.event === 'launches.changed') {
            void approvals.refresh(event.payload.projectId);
        }
    });
    const runner = new LaunchRunner({
        store,
        holds: approvals,
        sessions: managerSessions(sessions, foregroundGroup),
        checkCwd: (folder, cwd) => checkCwd(folder, cwd, (inside) => later.git().checkouts.paths(inside)),
        resolveEnv: (projectId, launchId, env) => secretStore.resolveEnv(projectId, launchId, env)
    });
    const agentHost = agentLaunches(store, runner, (sessionId) => sessions.get(sessionId)?.plainText() ?? Promise.resolve(null), approvals);
    // A chat closed for good (`chats.kill`) leaves no exit to observe, and a card it stood under must not wait on it.
    stores.lifecycle.on('closed', (nodeId) => approvals.forget(nodeId));
    const worktreesOf = (folder: string) =>
        later
            .git()
            .worktrees.list(folder)
            .then((list) => list.filter((worktree) => worktree.missing !== true))
            .catch((e: unknown) => {
                if (e instanceof GitError && e.code === 'not-a-repo') {
                    return [];
                }

                throw e;
            });
    const afterSettle = new AfterSettleLaunches({
        store: work.afterSettleStore,
        chats,
        launches: store,
        runner,
        projectOf: (chatId) => projects.index.locate(chatId)?.projectId ?? null,
        isPeerChat: (chatId) => agents.untrusted.node(chatId),
        folderOf: (projectId) => projects.index.folderOf(projectId),
        worktreesOf: async (folder) => (await worktreesOf(folder)).map((worktree) => worktree.path),
        pathInRepo,
        ofKind: (kind) => stores.outbox.ofKind(kind),
        enqueue: (projectId, chatId, entryWork) => agents.outboxLink.enqueue(projectId, chatId, entryWork)
    });
    agents.outboxLink.worker.handle('run-after-settle', (entry) => afterSettle.handle(entry));
    const beforeStart = new BeforeStartLaunches({
        store: work.beforeStartStore,
        chats,
        launches: store,
        runner,
        clock: realClock,
        outputOf: (projectId, launchId) => agentHost.text(projectId, launchId),
        projectOf: (chatId) => projects.index.locate(chatId)?.projectId ?? null,
        isPeerChat: (chatId) => agents.untrusted.node(chatId),
        folderOf: (projectId) => projects.index.folderOf(projectId),
        worktreesOf,
        pathInRepo,
        sendFirstPrompt: (chatId) => agents.chatManager.sendFirstPrompt(chatId),
        owes: (chatId) => stores.outbox.owes('run-before-start', chatId),
        enqueue: (projectId, chatId, entryWork) => agents.outboxLink.enqueue(projectId, chatId, entryWork)
    });
    agents.outboxLink.worker.handle('run-before-start', (entry) => beforeStart.handle(entry));
    stores.lifecycle.on('closed', (nodeId) => beforeStart.ended(nodeId));

    return { store, runner, approvals, secretStore, agentHost, afterSettle, beforeStart };
}
