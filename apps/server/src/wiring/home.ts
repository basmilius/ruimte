import { join } from 'node:path';
import type { TaskStore } from '@adecore/agents/coordination';
import { bestEffort } from '../best-effort.ts';
import type { UiSourceHosts } from '../chat/ui-sources.ts';
import { homePromptNote } from '../context/context-note.ts';
import type { EndpointIdentity } from '../endpoint-id.ts';
import { Feeds } from '../home/feeds.ts';
import { HomeAgent } from '../home/home-agent.ts';
import { HomeChats } from '../home/home-chat.ts';
import { HomeReadings } from '../home/home-readings.ts';
import { homeLinks, homeSources, projectUi } from '../home/home-sources.ts';
import { HomeStore } from '../home/home-store.ts';
import { Home } from '../home/home.ts';
import type { NodeLifecycle } from '../node-lifecycle.ts';
import type { OutboxStore } from '../outbox/outbox.ts';
import { machineTimeZone } from '../routines/machine-time-zone.ts';
import type { AgentsBundle } from './agents.ts';
import type { DaemonBundles } from './bundles.ts';
import type { GitBundle } from './git.ts';
import type { Later } from './later.ts';
import type { LaunchesBundle } from './launches.ts';
import type { ProjectsBundle } from './projects.ts';
import type { ProvidersBundle } from './providers.ts';
import type { RoutinesBundle } from './routines.ts';
import type { DaemonSeams } from './seams.ts';
import type { SecretsBundle } from './secrets.ts';
import type { UsageBundle } from './usage.ts';
import { waitCardsOf } from './wait-cards.ts';

export interface HomeBundle {
    home: Home;
    agent: HomeAgent;
    chats: HomeChats;
    store: HomeStore;
    /* What a chat of Home hears in front of a prompt about its device and the page there; null for any other chat. */
    promptNote(chatId: string, text: string): string | null;
}

interface HomeInput {
    home: string;
    identity: EndpointIdentity;
    providers: ProvidersBundle;
    agents: AgentsBundle;
    projects: ProjectsBundle;
    routines: RoutinesBundle;
    git: GitBundle;
    usage: UsageBundle;
    /* What the UI blocks of a chat read a project through, which a card that names one reads through as well. */
    uiHosts: UiSourceHosts;
    launches: LaunchesBundle;
    secrets: SecretsBundle;
    tasks: Pick<TaskStore, 'ofParent'>;
    outbox: Pick<OutboxStore, 'ofTarget'>;
    lifecycle: NodeLifecycle;
    later: Later<Pick<DaemonBundles, 'tunnels'>>;
    seams: Pick<DaemonSeams, 'clock' | 'git' | 'web'>;
}

/* Home: a page per device in `$RUIMTE_HOME/home.json`, its chats, and the live data its cards read. */
export function wireHome({
    home: folder,
    identity,
    providers,
    agents,
    projects,
    routines,
    git,
    usage,
    uiHosts,
    launches,
    secrets,
    tasks,
    outbox,
    lifecycle,
    later,
    seams
}: HomeInput): HomeBundle {
    const { clock } = seams;
    const { chats: core, sessions } = agents;
    const project = projects.store;
    const store = new HomeStore(join(folder, 'home.json'), () => clock.now());
    const chats = new HomeChats({
        store,
        projects: project,
        chats: core,
        installed: async () => (await providers.providers.list()).filter((provider) => provider.installed).map((provider) => provider.kind),
        insideCheckout: async (path) => (await seams.git.repositoryOf(path)) !== null,
        end: (chatId) => projects.endSession('chat', chatId),
        owed: (chatId) =>
            tasks.ofParent(chatId).some((task) => task.status === 'open' || task.wake === 'pending') ||
            // A person's answer to a card of the chat may still be on its way there.
            outbox.ofTarget(chatId).length > 0 ||
            waitCardsOf(
                {
                    merges: git.mergeProposals,
                    launches: launches.approvals,
                    secrets: secrets.service,
                    tunnels: later.tunnels().proposals,
                    projects: agents.proposals
                },
                chatId
            ).length > 0,
        moved: () => home.chatsMoved()
    });
    const feeds = new Feeds(seams.web, clock);
    const ui = projectUi(uiHosts, (projectId) => project.index.folderOf(projectId));
    const sources = homeSources(
        {
            index: project.index,
            projects: () => project.list(),
            chats: () => core.list(),
            terminals: () => sessions.list(),
            routines: async () => (await routines.routines.list()).routines,
            isChats: (projectId) => project.index.folderOf(projectId) === project.scratchFolder,
            hosts: git.hosts,
            shownChanges: git.shownChanges,
            worktreePaths: (path) => git.checkouts.paths(path),
            limits: () => usage.limits.snapshot(),
            usage: (period) => usage.usage.summary(period),
            feeds,
            nameOfCli: (kind) => providers.nameOfCli(kind),
            now: () => clock.now(),
            timeZone: () => machineTimeZone()
        },
        ui
    );
    const readings = new HomeReadings({
        sources,
        openProjects: () => project.openProjects(),
        clock,
        link: homeLinks(
            ui,
            (id) => uiHosts.node(id),
            () => project.openProjects()
        )
    });
    const home = new Home({
        store,
        chats,
        readings,
        reachable: () => identity.reachOpenProjects,
        send: (chatId, text, requestId) => core.send(chatId, text, {}, [], requestId),
        sentUnder: (chatId, requestId) => core.get(chatId)?.sentUnder(requestId) ?? null,
        now: () => clock.now()
    });
    const agent = new HomeAgent({
        store,
        home,
        feeds,
        roleOf: (chatId) => chats.roleOf(chatId),
        visitor: (chatId) => {
            const place = project.locate(chatId);

            if (place === null || agents.untrusted.fromPeer(chatId)) {
                return null;
            }

            return { projectId: place.folder === project.scratchFolder ? null : place.projectId };
        },
        // One the person removed since has no page to write.
        deviceOf: (chatId) => store.device(chats.deviceOf(chatId) ?? '')?.id ?? null,
        routineTitle: (chatId) => project.hiddenAgents.get(chatId)?.node.title ?? null,
        openProjects: () => project.openProjects(),
        reachable: () => identity.reachOpenProjects,
        now: () => clock.now()
    });

    core.observe((event) => {
        if (event.event !== 'chat.event' || !chats.has(event.payload.chatId)) {
            return;
        }

        const { chatId, event: change } = event.payload;

        if (change.type === 'item' && change.item.kind === 'user') {
            chats.asked(chatId);
        } else if (change.type === 'info' && chats.isLeaving(chatId)) {
            chats.sweepSoon();
        }
    });
    // A terminal has no turn of its own, so the status its hooks report says when one ended.
    sessions.observe((event) => {
        if (event.event !== 'session.status') {
            return;
        }

        const { sessionId, agent: reported } = event.payload;

        if (reported === null || reported.status === 'idle' || reported.status === 'error') {
            // A page that could not be written must not fail the hook of the CLI.
            void bestEffort('Taking empty cards off Home', (async () => agent.settle(sessionId))());
        }
    });
    lifecycle.on('placed', () => home.chatsMoved());
    lifecycle.on('turnEnded', (chatId) => agent.settle(chatId));
    lifecycle.on('exited', (nodeId) => agent.settle(nodeId));
    lifecycle.on('closed', (nodeId) => agent.settle(nodeId));

    return {
        home,
        agent,
        chats,
        store,
        promptNote: (chatId, text) => {
            const device = store.device(chats.deviceOf(chatId) ?? '');

            return device === null ? null : homePromptNote(device, home.cardOf(chatId, text));
        }
    };
}
