import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatCore, VisualStore } from '@adecore/agents/chat';
import type { AgentLineageStore, NoticeStore, OutboxWorker, TaskStore } from '@adecore/agents/coordination';
import type { ChatProvider, ProviderAccountsService } from '@adecore/agents/providers';
import type { ManualClock } from '@adecore/agents/testing';
import type { ChatItem, ChatTurnItem, ProjectContent, ServerFrame } from '@ruimte/contracts';
import type { AgentHost } from '../agent-calls/host.ts';
import type { PendingPromptStore } from '../agent-calls/pending-prompts.ts';
import type { Area } from '../area.ts';
import type { ChatManager } from '../chat/chat-manager.ts';
import type { Dispatcher } from '../dispatcher.ts';
import type { MachineBuiltIn } from '../extensions/built-ins.ts';
import type { Checkpoints } from '../git/checkpoints.ts';
import type { Worktrees } from '../git/worktrees.ts';
import type { EndChildrenWiring } from '../outbox/end-children.ts';
import type { OutboxStore, OutboxWork } from '../outbox/outbox.ts';
import type { RemoteTasks, RemoteTasksDeps } from '../peer/giver/remote-tasks.ts';
import type { PeerTasks } from '../peer/worker/peer-tasks.ts';
import type { PlanStore } from '../plans/plan-store.ts';
import type { MovedTaskStore } from '../projects/moved-tasks.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { SkillDisk } from '../skills/skill-disk.ts';
import type { TaskWiring } from '../tasks/wiring.ts';
import { toolAnswer, toolCall } from '../tools/tool-test-helpers.ts';
import type { VisualHost } from '../visuals/agent-host.ts';
import { VisualRenderError } from '../visuals/renderer.ts';
import type { PublicWeb } from '../web/public-get.ts';
import { wireDaemon } from '../wire-daemon.ts';
import type { DaemonBundles } from '../wiring/bundles.ts';
import type { OutboxLink } from '../wiring/outbox.ts';
import { testRuntime, testSeams, type TestFakes, type TestSeamChoices, type TestSeams } from './test-seams.ts';

/* One run of the daemon over a home, wired by `wireDaemon` with the seams of `test-seams.ts` where a process or the outside world would be. */
export interface TestDaemon extends Pick<TestFakes, 'adapter' | 'claude' | 'codex' | 'chatEnvs' | 'chatCommands' | 'alerts' | 'enqueued' | 'machineSteps'> {
    tasks: TaskStore;
    movedTasks: MovedTaskStore;
    notices: NoticeStore;
    lineage: AgentLineageStore;
    prompts: PendingPromptStore;
    outbox: OutboxStore;
    /* What the daemon's own services owe the outbox through, as the cards' answers do. */
    link: OutboxLink;
    worker: OutboxWorker<OutboxWork>;
    sessions: SessionManager;
    chats: ChatCore;
    chatManager: ChatManager;
    plans: PlanStore;
    visuals: VisualStore;
    dispatcher: Dispatcher;
    /* What a connection subscribes a client to. */
    areas: readonly Area[];
    wiring: TaskWiring;
    endChildren: EndChildrenWiring;
    /* The tasks other machines gave. */
    peerTasks: PeerTasks;
    /* The tasks this machine gave other machines. */
    remoteTasks: RemoteTasks;
    host: AgentHost;
    /* Every bundle the wiring made, for what a test reads that no field above names. */
    bundles: DaemonBundles;
    /* A request over the wire from one client, answered by the same handlers a socket reaches. */
    request(type: string, payload: unknown): Promise<ServerFrame>;
    /* Resolves once what a deleted node took along (an unused fork's record) is gone. */
    pruned(): Promise<void>;
    /* Resolves once `check` holds, looked at again on every event and every task written. */
    until(check: () => boolean): Promise<void>;
    /* Resolves once the chats a restart cut off are taken up, `chatId` loaded among them if it was one. */
    recovered(chatId: string): Promise<void>;
    /* Flips switches of the machine, as a person does in its settings. */
    setSwitches(flags: { resumeAtReset?: boolean; visualReplies?: boolean; shareClaudeMemory?: boolean }): Promise<void>;
    stop(): Promise<void>;
}

interface TestDaemonOptions extends TestSeamChoices {
    store: ProjectStore;
    clock: ManualClock;
    checkpoints?: Checkpoints;
    /* Real worktrees for the tools; without them a project is in no repository. */
    worktrees?: Worktrees;
    /* The machine's switches a test flips; resuming after a limit is off and visual replies on, as on a fresh machine. */
    machine?: { resumeAtReset: boolean; visualReplies?: boolean };
    /* The accounts of the CLIs; without them every CLI has only its default account. */
    accounts?: ProviderAccountsService;
    /* What names a chat after its first turn; nothing unless a test gives one. */
    nameChat?: TestSeams['nameChat'];
    /* What a running turn says about the plan of its account. */
    onLimits?: (update: Parameters<TestSeams['observers']['limits']>[0]) => void;
    /* How pages are previewed and measured; without it a preview is refused and a page shown without heights. */
    visualRender?: Partial<Pick<VisualHost, 'preview' | 'measure'>>;
    /* The machines this one gives tasks to: which are linked, the link to each and the reconnect owed while one is away. */
    remote?: {
        machines: NonNullable<AgentHost['remote']>['machines'];
        connections: RemoteTasksDeps['connections'];
        reconnect: RemoteTasksDeps['reconnect'];
    };
    /* How this machine, working for another, tells it that a task settled. */
    peer?: {
        notify: (machineId: string, nodeId: string) => void;
    };
    /* Providers in place of the built-ins of their kind, such as the Claude API on a service of the test's own. */
    providers?: readonly ChatProvider[];
    /* Where the skills Ruimte ships are written; an empty disk in memory unless a test needs one that fails. */
    skillDisk?: SkillDisk;
    /* The built-ins this daemon carries; none unless a test brings a fixture. */
    builtIns?: readonly MachineBuiltIn[];
    /* Runs it as the quiet machine of a desktop app in machine mode `none` (`--host-role`). */
    hostRole?: boolean;
    /* The pages of the web a feed is read from; without it no site answers. */
    web?: PublicWeb;
}

export async function bootTestDaemon(options: TestDaemonOptions): Promise<TestDaemon> {
    const { home, store, worktrees, checkpoints, machine = { resumeAtReset: false }, accounts, onLimits, visualRender, remote, peer, providers = [] } = options;
    const base = testSeams(options);
    const seams: TestSeams = {
        ...base,
        projectStore: () => store,
        providers: { ...base.providers, added: providers },
        git: {
            ...base.git,
            ...(worktrees ? { worktrees: () => worktrees } : {}),
            ...(checkpoints ? { checkpoints: () => checkpoints } : {})
        },
        observers: { ...base.observers, ...(onLimits ? { limits: onLimits } : {}) },
        ...(accounts ? { accounts: () => accounts } : {}),
        ...(remote ? { remote: { connections: () => remote.connections, reconnect: () => remote.reconnect } } : {}),
        ...(peer ? { peerNotify: () => peer.notify } : {}),
        ...(options.skillDisk ? { skillDisk: options.skillDisk } : {}),
        ...(options.builtIns ? { builtIns: options.builtIns } : {}),
        ...(options.web ? { web: options.web } : {}),
        ...(options.nameChat ? { nameChat: options.nameChat } : {})
    };
    const wired = await wireDaemon({ runtime: testRuntime(home, options.hostRole === true), launcher: 'standalone', seams, shutdown: async () => undefined });
    const { stores, agents, work, agentHost: host, machine: machineBundle } = wired.bundles;
    const { sessions, chats, chatManager } = agents;
    const { fakes } = seams;

    // Written down by `setSwitches`, so a second boot over the same home starts from what a fresh machine has, as the test says.
    await machineBundle.identity.setSwitches({ resumeAtReset: machine.resumeAtReset, visualReplies: machine.visualReplies ?? true });

    // A test starts no render child, so without its own answers this machine renders as one without a browser.
    host.visuals = {
        ...host.visuals!,
        preview: () => Promise.reject(new VisualRenderError('preview-unavailable', 'This machine has no browser')),
        measure: async () => undefined,
        ...visualRender
    };

    if (remote) {
        host.remote = { ...host.remote!, machines: remote.machines };
    }

    // The start production runs, with no socket to serve: the outbox and every clock of the daemon start here, as in the app.
    await wired.start({ port: 0, requestStop: () => undefined, serve: () => undefined });
    sessions.observe(fakes.recheck);
    chats.observe(fakes.recheck);
    // A task is written after the event that settled it, so the wait looks again once it is on disk.
    stores.tasks.onChange(() => queueMicrotask(fakes.recheck));

    return {
        tasks: stores.tasks,
        movedTasks: stores.movedTasks,
        notices: stores.notices,
        lineage: stores.lineage,
        prompts: stores.prompts,
        outbox: stores.outbox,
        link: agents.outboxLink,
        worker: work.worker,
        sessions,
        chats,
        chatManager,
        plans: agents.plans,
        visuals: agents.visuals,
        adapter: fakes.adapter,
        dispatcher: wired.dispatcher,
        areas: wired.areas,
        claude: fakes.claude,
        codex: fakes.codex,
        chatEnvs: fakes.chatEnvs,
        chatCommands: fakes.chatCommands,
        wiring: work.tasks,
        endChildren: work.endChildren,
        peerTasks: work.peerTasks,
        remoteTasks: work.remoteTasks,
        host,
        bundles: wired.bundles,
        alerts: fakes.alerts,
        enqueued: fakes.enqueued,
        machineSteps: fakes.machineSteps,
        request: async (type, payload) => {
            const frames: ServerFrame[] = [];
            await wired.dispatcher.handle({ id: 'client-1', send: (frame) => frames.push(frame) }, JSON.stringify({ id: 'request', type, payload }));
            return frames[0]!;
        },
        pruned: async () => {
            await Promise.all(fakes.drops);
        },
        until: fakes.until,
        recovered: async (chatId) => {
            await chats.recoverInterrupted();

            // The start recovers beside the daemon answering, and the call above passes by a chat that one is still loading.
            if (chats.isLoading(chatId)) {
                await chats.create({ chatId });
            }
        },
        setSwitches: (flags) => machineBundle.identity.setSwitches(flags),
        stop: async () => {
            await wired.stop();
            sessions.killAll();
            for (const info of chats.list()) {
                await chats.get(info.chatId)?.dispose();
            }
        }
    };
}

/* A project saved from `content` in a fresh folder and released, as a project no window holds is. */
export async function releasedProject(
    prefix: string,
    content: ProjectContent
): Promise<{ root: string; home: string; folder: string; store: ProjectStore; projectId: string }> {
    const root = await mkdtemp(join(tmpdir(), prefix));
    const home = join(root, 'home');
    const folder = join(root, 'repo');
    await mkdir(folder, { recursive: true });
    const store = new ProjectStore(home, projectLinks(), projectOverlays(home));
    const opened = await store.openProject({ folder });
    const projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, content);
    store.release(projectId);
    return { root, home, folder, store, projectId };
}

/* Ends what a test ran over the folder of `releasedProject`: its daemons in the order they started, the store they share and the folder. */
export async function stopAll(running: ReadonlyArray<Pick<TestDaemon, 'stop'>>, store: ProjectStore, root: string): Promise<void> {
    for (const daemon of running) {
        await daemon.stop();
    }

    store.closeAll();
    await rm(root, { recursive: true, force: true });
}

export function itemsOf(daemon: Pick<TestDaemon, 'chats'>, chatId: string): ChatItem[] {
    return daemon.chats.get(chatId)?.thread.list() ?? [];
}

export function turnsOf(daemon: Pick<TestDaemon, 'chats'>, chatId: string): ChatTurnItem[] {
    return itemsOf(daemon, chatId).filter((item): item is ChatTurnItem => item.kind === 'turn');
}

/* The turns the outbox opened in `chat-lead` with the results of its tasks. */
export function wakeTurns(daemon: Pick<TestDaemon, 'chats'>): ChatTurnItem[] {
    return turnsOf(daemon, 'chat-lead').filter((turn) => turn.taskIds !== undefined);
}

/* A tool of a toolkit the node `caller` calls with JSON input: its lines, or a refusal as its `refused` rows. */
export async function invokeTool(daemon: Pick<TestDaemon, 'host'>, caller: string, name: string, input: Record<string, unknown>): Promise<string[]> {
    return (await toolAnswer(name, input, toolCall(caller, daemon.host))).lines;
}
