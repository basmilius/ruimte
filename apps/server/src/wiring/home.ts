import { join } from 'node:path';
import type { UiSourceHosts } from '../chat/ui-sources.ts';
import { homePromptNote } from '../context/context-note.ts';
import type { EndpointIdentity } from '../endpoint-id.ts';
import { HomeAgent } from '../home/home-agent.ts';
import { HomeChats } from '../home/home-chat.ts';
import { HomeReadings } from '../home/home-readings.ts';
import { homeLinks, homeSources, projectUi } from '../home/home-sources.ts';
import { HomeStore } from '../home/home-store.ts';
import { Home } from '../home/home.ts';
import { PromptDevices } from '../home/prompt-devices.ts';
import type { NodeLifecycle } from '../node-lifecycle.ts';
import { machineTimeZone } from '../routines/machine-time-zone.ts';
import type { AgentsBundle } from './agents.ts';
import type { GitBundle } from './git.ts';
import type { ProjectsBundle } from './projects.ts';
import type { ProvidersBundle } from './providers.ts';
import type { RoutinesBundle } from './routines.ts';
import type { DaemonSeams } from './seams.ts';
import type { UsageBundle } from './usage.ts';

export interface HomeBundle {
    home: Home;
    agent: HomeAgent;
    chats: HomeChats;
    prompts: PromptDevices;
    store: HomeStore;
    /* What the Home chat hears in front of a prompt about the device it came from; null for any other chat or prompt. */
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
    lifecycle: NodeLifecycle;
    seams: Pick<DaemonSeams, 'clock' | 'git'>;
}

/* Home: a page per device in `$RUIMTE_HOME/home.json`, its one chat, and the live data its cards read. */
export function wireHome({ home: folder, identity, providers, agents, projects, routines, git, usage, uiHosts, lifecycle, seams }: HomeInput): HomeBundle {
    const { clock } = seams;
    const { chats: core, sessions } = agents;
    const project = projects.store;
    const store = new HomeStore(join(folder, 'home.json'), () => clock.now());
    const prompts = new PromptDevices();
    const chats = new HomeChats({
        store,
        projects: project,
        chats: core,
        installed: async () => (await providers.providers.list()).filter((provider) => provider.installed).map((provider) => provider.kind),
        insideCheckout: async (path) => (await seams.git.repositoryOf(path)) !== null
    });
    const ui = projectUi(uiHosts, (projectId) => project.index.folderOf(projectId));
    const sources = homeSources(
        {
            index: project.index,
            chats: () => core.list(),
            terminals: () => sessions.list(),
            routines: async () => (await routines.routines.list()).routines,
            isChats: (projectId) => project.index.folderOf(projectId) === project.scratchFolder,
            hosts: git.hosts,
            shownChanges: git.shownChanges,
            worktreePaths: (path) => git.checkouts.paths(path),
            limits: () => usage.limits.snapshot(),
            usage: (period) => usage.usage.summary(period),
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
        prompts,
        readings,
        reachable: () => identity.reachOpenProjects,
        send: (chatId, text, requestId) => core.send(chatId, text, {}, [], requestId),
        sentUnder: (chatId, requestId) => core.get(chatId)?.sentUnder(requestId) ?? null,
        now: () => clock.now()
    });
    const agent = new HomeAgent({
        store,
        home,
        roleOf: (chatId) => chats.roleOf(chatId),
        visitor: (chatId) => {
            const place = project.locate(chatId);

            if (place === null || agents.untrusted.fromPeer(chatId)) {
                return null;
            }

            return { projectId: place.folder === project.scratchFolder ? null : place.projectId };
        },
        // One the person removed since has no page to write.
        promptDevice: () => store.device(prompts.current ?? '')?.id ?? null,
        routineTitle: (chatId) => project.hiddenAgents.get(chatId)?.node.title ?? null,
        openProjects: () => project.openProjects(),
        reachable: () => identity.reachOpenProjects,
        now: () => clock.now()
    });

    // A message goes into the thread as its turn opens, which is when the agent begins to work for that device.
    core.observe((event) => {
        if (event.event !== 'chat.event' || event.payload.chatId !== store.chat?.chatId) {
            return;
        }

        const change = event.payload.event;

        if (change.type === 'info') {
            prompts.queued(change.info.queue ?? []);
        } else if (change.type === 'item' && change.item.kind === 'user') {
            prompts.went(change.item);
        } else if (change.type === 'item' && change.item.kind === 'turn' && change.item.origin === 'agent') {
            prompts.woke(change.item.id);
        }
    });
    lifecycle.on('placed', () => home.chatMoved());
    lifecycle.on('turnEnded', (chatId) => agent.settle(chatId));
    lifecycle.on('exited', (nodeId) => agent.settle(nodeId));
    lifecycle.on('closed', (nodeId) => agent.settle(nodeId));

    return {
        home,
        agent,
        chats,
        prompts,
        store,
        promptNote: (chatId, text) => {
            const from = chatId === store.chat?.chatId ? prompts.of(text) : null;
            const device = from === null ? null : store.device(from.deviceId ?? '');

            return from === null || device === null ? null : homePromptNote(device, from.card);
        }
    };
}
