import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { renderTranscript } from '@adecore/agents/context';
import { CustomLanguageServerInputSchema, extensionChatOf, type ExtensionActionName, type ExtensionTerminalProfile } from '@ruimte/contracts';
import { extensionActionCall } from '../actions/context.ts';
import { projectChatSearch } from '../chat/project-search.ts';
import type { ChatDocument } from '../context/context-store.ts';
import { errorText } from '../error-text.ts';
import { ExtensionAgentProviders } from '../extensions/agent-providers.ts';
import type {
    ExtensionActionsPort,
    ExtensionAgentsPort,
    ExtensionChatsPort,
    ExtensionDatabasePort,
    ExtensionProjectsPort,
    ExtensionUsagePort,
    ProjectCallMachine
} from '../extensions/calls/call.ts';
import { ChatChanges, type ExtensionChatThread } from '../extensions/chat-changes.ts';
import { extensionChatStarter } from '../extensions/extension-chat.ts';
import { extensionChatControl } from '../extensions/extension-chats.ts';
import { ExtensionHost, type ExtensionProject } from '../extensions/extension-host.ts';
import { extensionNodes, ownNodesOf } from '../extensions/extension-nodes.ts';
import { linuxArchOf } from '../extensions/linux-runtime.ts';
import { runMachineAction, outputOf } from '../extensions/machine-actions.ts';
import { MachineSources, reachEnv } from '../extensions/machine-sources.ts';
import { NotificationChannels } from '../extensions/notification-channels.ts';
import { OpenProjects } from '../extensions/open-projects.ts';
import { terminalStopRefusal, terminalWriteRefusal } from '../extensions/policy.ts';
import { ExtensionProblems } from '../extensions/problems.ts';
import { projectAgents } from '../extensions/project-agents.ts';
import { ExtensionProjectEvents } from '../extensions/project-events.ts';
import { extensionProjectFiles, type ExtensionFilesPort } from '../extensions/project-files.ts';
import { extensionProjectGit, type ExtensionGitPort } from '../extensions/project-git.ts';
import { runPrompt, stoppedBy, streamPrompt } from '../extensions/prompt-runs.ts';
import { ExtensionRefusal, refuse, unknownProject } from '../extensions/refusal.ts';
import { ExtensionStore } from '../extensions/store.ts';
import { TerminalExits } from '../extensions/terminal-exits.ts';
import { ExtensionTerminals, extensionTerminalOpener, insideProject, withoutTerminal, type ExtensionTerminalPort } from '../extensions/terminals.ts';
import { ExtensionUiSources } from '../extensions/ui-sources.ts';
import { listSearchableFiles } from '../fs/search.ts';
import { trashPath } from '../fs/trash.ts';
import type { ExtensionHandlerDeps } from '../handlers/extensions.ts';
import { HostFolders } from '../host-role.ts';
import { LaunchSources } from '../launches/sources.ts';
import { HEADLESS_TERMINAL } from '../outbox/start-agent.ts';
import { markDrawnChat } from '../projects/drawn-chat.ts';
import type { ProfileStart } from '../sessions/manager.ts';
import { shellQuoteAlways } from '../shell-quote.ts';
import type { DaemonBundles } from './bundles.ts';
import type { Later } from './later.ts';
import type { DaemonSeams } from './seams.ts';

const EXTENSION_QUERY_ROWS = 500;

export interface ExtensionsBundle {
    host: ExtensionHost;
    /* What happens in the projects, told to `server/` and to the clients that follow it. */
    events: ExtensionProjectEvents;
    /* The terminals an extension opened or a profile starts, which a project's `placed` event prunes. */
    terminals: ExtensionTerminals;
    /* Hears each terminal start and end, for the extension that opened it. */
    exits: TerminalExits;
    /* What the problem sources of extensions report, which a client and an agent read beside the language servers'. */
    problems: ExtensionProblems;
    /* What the launch sources of extensions list, which the launch store resolves beside a project's own. */
    launchSources: LaunchSources;
    /* The places the machine sources of extensions list, and the start of a machine in one. */
    machineSources: MachineSources;
    /* The folders the app picked for the machine sources, in the host role alone; null on any other machine. */
    hostFolders: HostFolders | null;
    /* The notification channels of extensions and which a person turned on, which the push service tells when a phone would hear. */
    notificationChannels: NotificationChannels;
    /* The UI sources of extensions, which a block in a chat reads and a chat's prompt names. */
    uiSources: ExtensionUiSources;
    /* The agents extensions describe, offered among the machine's providers. */
    agentProviders: ExtensionAgentProviders;
    /* A client put a project on screen, or the last one closed it: what an extension with `projects.read` follows. */
    projectOpened(projectId: string): void;
    projectClosed(projectId: string): void;
    /* The terminal profiles a person may pick in this project. */
    terminalProfiles(projectId: string): Promise<ExtensionTerminalProfile[]>;
    /* What the profile of this node starts its session with; null for a node without one. */
    profileStart(sessionId: string, cwd: string): Promise<ProfileStart | null>;
    /* What the requests of `extension.*` read from the machine. */
    handlerDeps(): ExtensionHandlerDeps;
    /* The text of one chat, as `chats.read` and `extension.chatRead` give it, with `since` only what changed after that seq. */
    readChat(chatId: string, since?: number): Promise<ExtensionChatThread>;
    /* Which items of a chat changed after a seq, heard from every numbered event of the chats. */
    chatChanges: ChatChanges;
    /* A chat for an export, as `extension.chatDocument` gives it. */
    chatDocument(chatId: string, tail: number | null): Promise<ChatDocument | null>;
    /* What an extension's own node says to the agent that reads it as context. */
    nodeText(extension: string, nodeId: string): Promise<string | null>;
}

type ExtensionsLater = Later<
    Pick<
        DaemonBundles,
        | 'agents'
        | 'providers'
        | 'projects'
        | 'databases'
        | 'artifacts'
        | 'language'
        | 'agentHost'
        | 'actions'
        | 'git'
        | 'machine'
        | 'launches'
        | 'stores'
        | 'processes'
        | 'usage'
        | 'network'
        | 'work'
    >
>;

/* What the extensions take from the seams: the built-ins, where the development extensions live, and what runs the programs of a machine start. */
type ExtensionSeams = Pick<DaemonSeams, 'clock' | 'builtIns' | 'developmentExtensions' | 'machineSteps' | 'linuxRuntimes' | 'env'>;

/*
 * The extension host with everything it asks of the machine, built before the machine is up: each
 * ask reaches the bundle that answers it through `later`, so none is patched in after the start.
 */
export function wireExtensions({ home, hostRole }: { home: string; hostRole: boolean }, seams: ExtensionSeams, later: ExtensionsLater): ExtensionsBundle {
    const index = () => later.projects().store.index;
    const linuxRuntimes = seams.linuxRuntimes(home);
    // A machine in the host role opens no project, so its machine sources are asked about the folders the app picked.
    const hostFolders = hostRole ? new HostFolders() : null;
    const chatChanges = new ChatChanges();
    const readWholeChat = async (chatId: string): Promise<string> =>
        (await later.agents().context.answerSource('extension', { id: chatId, kind: 'chat', title: chatId }, null, null)).text ?? '';
    const readChat = async (chatId: string, since?: unknown): Promise<ExtensionChatThread> => {
        if (since !== undefined && (typeof since !== 'number' || !Number.isInteger(since) || since < 0)) {
            throw new ExtensionRefusal('invalid-input', 'since is a seq of the chat, a whole number from 0');
        }

        // Before the read, so a change that lands during it is read again next time rather than lost.
        const seq = chatChanges.seqOf(chatId);
        const changed = since === undefined ? null : chatChanges.after(chatId, since);

        if (changed === null) {
            return { text: await readWholeChat(chatId), seq, whole: true };
        }

        const { chats } = later.agents();
        const items = chats.get(chatId)?.thread.list() ?? (await chats.readChat(chatId))?.items ?? [];

        return { text: renderTranscript(items.filter((item) => changed.has(item.id))), seq, whole: false };
    };
    const folderOfProject = (projectId: string): string => {
        const folder = index().folderOf(projectId);

        if (folder === null) {
            throw unknownProject(projectId);
        }

        return folder;
    };
    const startChat: ExtensionChatsPort['start'] = (...args) =>
        extensionChatStarter({
            host: later.agentHost(),
            actions: later.actions(),
            folderOf: (projectId) => index().folderOf(projectId),
            projectOfFolder: (folder) => index().projectOfFolder(folder),
            pickedMode: () => later.stores().newChatMode.get(),
            markDrawn: (projectId, viewId, extensionId) => markDrawnChat(later.projects().store, projectId, viewId, extensionId)
        })(...args);
    const terminals = new ExtensionTerminals(join(home, 'extension-terminals.json'));
    const exits = new TerminalExits((exit) => events.terminalExited(exit));
    const worktreePaths = (folder: string): Promise<string[]> => later.git().checkouts.paths(folder);
    const readTerminal = async (nodeId: string): Promise<string> => {
        const text = await later.agents().sessions.get(nodeId)?.plainText();

        if (text === undefined) {
            throw new ExtensionRefusal('not-found', `No terminal ${nodeId} runs on this machine`);
        }

        return text;
    };
    const openTerminal = (...args: Parameters<ReturnType<typeof extensionTerminalOpener>>) =>
        extensionTerminalOpener({
            projects: later.agentHost().projects,
            terminals,
            folderOf: (projectId) => index().folderOf(projectId),
            worktreePaths,
            nodeSize: (kind) => later.agentHost().machine.nodeSize(kind),
            // Its client attaches to this session once it draws the node, and fits it to that node then.
            start: async (nodeId, cwd, command) => {
                exits.hold(nodeId);

                try {
                    // The extension's own command and nothing of a project file, so nothing holds it for approval, as a profile's program.
                    const program = command === undefined ? {} : { exec: command, profiled: true };

                    await later.agents().sessions.create({ sessionId: nodeId, cwd, ...program, ...HEADLESS_TERMINAL });
                } catch (e) {
                    exits.release(nodeId);

                    throw e;
                }
            }
        })(...args);
    /* Ends the shell of a terminal, as a person's stop does, so what the terminal held is let go of first. */
    const endTerminal = async (nodeId: string): Promise<void> => {
        await later.stores().lifecycle.emit('closed', nodeId);
        await later.agents().sessions.kill(nodeId);
    };
    const refuseUnlessOpened = (id: string, nodeId: string): void => refuse(terminalStopRefusal(id, nodeId, terminals.get(nodeId)));
    const terminalPort: ExtensionTerminalPort = {
        open: async (...args) => {
            const opened = await openTerminal(...args);

            // After the answer went out, which takes no more than the microtasks between here and the socket or the pipe.
            setImmediate(() => exits.release(opened.nodeId));

            return opened;
        },
        read: readTerminal,
        write: async (id, nodeId, text) => {
            const sessions = later.agents().sessions;

            refuse(terminalWriteRefusal(id, nodeId, terminals.get(nodeId), sessions.awaitsPerson(nodeId)));

            if (sessions.live(nodeId) === undefined) {
                throw new ExtensionRefusal('unavailable', `The terminal ${nodeId} does not run`);
            }

            // Without a client, so the text sizes the terminal to nobody's window.
            sessions.write(nodeId, text);
        },
        stop: async (id, nodeId) => {
            refuseUnlessOpened(id, nodeId);

            if (later.agents().sessions.live(nodeId) === undefined) {
                return false;
            }

            await endTerminal(nodeId);

            return true;
        },
        close: async (id, projectId, nodeId, check) => {
            refuseUnlessOpened(id, nodeId);
            check();

            // Before the write, since a shell that outlived its node would answer to nothing. One that ended by itself is still listed.
            if (later.agents().sessions.get(nodeId) !== undefined) {
                await endTerminal(nodeId);
            }

            await later.projects().store.mutate(projectId, (content) => ({ content: withoutTerminal(content, nodeId), result: undefined }));
        }
    };
    const projectOf = async (projectId: string): Promise<ExtensionProject> => {
        const folder = folderOfProject(projectId);
        const known = (await later.projects().store.known()).find((entry) => entry.projectId === projectId);

        return { id: projectId, name: known?.name ?? basename(folder), folder };
    };
    const problems = new ExtensionProblems({
        folderOf: (projectId) => index().folderOf(projectId),
        holders: (projectId) => later.projects().store.holdersOf(projectId)
    });
    // Made on the first ask, since the watcher it stands on is wired after the extensions.
    let files: ExtensionFilesPort | null = null;
    const projectFiles = (): ExtensionFilesPort => {
        files ??= extensionProjectFiles({
            // A machine source on the quiet machine reads the folder the app picked, which is no project there.
            folderOf: (projectId) => hostFolders?.get(projectId)?.folder ?? index().folderOf(projectId),
            machineHome: later.machine().machineHome,
            watcher: later.git().folders,
            listFiles: listSearchableFiles,
            trash: trashPath
        });

        return files;
    };
    let git: ExtensionGitPort | null = null;
    const projectGit = (): ExtensionGitPort => {
        git ??= extensionProjectGit({ machineHome: later.machine().machineHome, statuses: later.git().statuses, worktrees: later.git().worktrees });

        return git;
    };
    const projectOfNode = (nodeId: string): string | null => index().locate(nodeId)?.projectId ?? null;
    const projects: ExtensionProjectsPort = {
        folderOf: (projectId) => index().folderOf(projectId),
        content: async (projectId) => {
            // Asked first, so one this machine does not know answers in the extension's words.
            folderOfProject(projectId);

            return later.projects().store.read(projectId);
        },
        projectOfNode,
        readSource: async (source, projectId) => (await later.agents().context.answerSource('extension', source, null, null, projectId)).text ?? ''
    };
    const actionCall = (id: string, projectId: string) =>
        extensionActionCall(later.agentHost(), { projectId, folder: folderOfProject(projectId), standing: 'outside', canvasId: null }, id);
    const actions: ExtensionActionsPort = {
        execute: async (id, projectId, name, input) => outputOf(await later.actions().execute(name, input, actionCall(id, projectId))),
        run: async (id, projectId, action, input) => {
            const call = actionCall(id, projectId);

            // The host let through only a name of `EXTENSION_ACTIONS`.
            return runMachineAction(action as ExtensionActionName, input, {
                execute: async (name, translated) => outputOf(await later.actions().execute(name, translated, call)),
                publish: (files) => later.artifacts().artifacts.publishFor(projectId, files),
                readCapture: async (path) => new Uint8Array(await readFile(path)),
                checkFile: (path) => projectFiles().check(projectId, path)
            });
        }
    };
    const promptRunner = () => ({ providers: later.providers().providers, clock: seams.clock });
    const chats = (): ExtensionChatsPort => ({
        list: async (projectId) =>
            (await later.agents().chats.list()).filter((info) => info.hidden !== true && projectOfNode(info.chatId) === projectId).map(extensionChatOf),
        read: readChat,
        start: startChat,
        run: (folder, options, signal) => stoppedBy(signal, (stop) => runPrompt(promptRunner(), folder, options, stop)),
        stream: (folder, options, chunk, signal) => stoppedBy(signal, (stop) => streamPrompt(promptRunner(), folder, options, stop, chunk)),
        ...extensionChatControl({
            chats: later.agents().chats,
            lineage: later.stores().lineage,
            starts: later.agentHost().starts,
            forks: later.agentHost().forks,
            summarize: (chatId) => later.work().summaries.summarize(chatId),
            plans: later.agents().plans,
            // The call was held to the project it names before it came here.
            search: projectChatSearch(index(), later.agents().chats, async () => true),
            checkoutOf: (folder) => later.git().checkouts.checkoutOf(folder)
        })
    });
    const agents: ExtensionAgentsPort = {
        list: async (projectId) => {
            const { chats: running, sessions } = later.agents();
            const infos = await running.list();

            return projectAgents({
                nodes: index()
                    .sessionNodes(projectId)
                    .filter(({ id }) => !index().isHiddenChat(id)),
                titleOf: (nodeId) => index().titleFor(nodeId) ?? '',
                chats: new Map(infos.map((info) => [info.chatId, info])),
                terminals: new Map(sessions.list().map(({ sessionId, agent }) => [sessionId, agent ?? null]))
            });
        }
    };
    const databases: ExtensionDatabasePort = {
        connections: (place) => later.databases().agents.usable(place),
        query: async (projectId, connection, sql) => {
            const folder = folderOfProject(projectId);
            const { result } = await later
                .databases()
                .agents.query({ projectId, folder }, 'extension', connection, sql, { schema: null, limit: EXTENSION_QUERY_ROWS });

            return {
                columns: result.columns.map((column) => column.name),
                rows: result.rows.map((row) => [...row]),
                hasMore: result.hasMore
            };
        }
    };
    const usage: ExtensionUsagePort = {
        today: () => {
            const now = new Date();

            return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
        },
        summary: (from, to) =>
            later.usage().usage.summary({ from, to, resolution: 'day', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }),
        limits: () => later.usage().limits.snapshot(),
        providers: () => later.providers().providers.current()
    };
    const machine: ProjectCallMachine = {
        projects: () => projects,
        actions: () => actions,
        files: projectFiles,
        git: projectGit,
        nodes: () =>
            extensionNodes({
                folderOf: (projectId) => index().folderOf(projectId),
                mutate: (projectId, apply) => later.projects().store.mutate(projectId, apply)
            }),
        agents: () => agents,
        chats,
        terminals: () => terminalPort,
        problems: () => problems,
        databases: () => databases,
        processes: () => later.processes().processes,
        usage: () => usage,
        drawings: () => later.projects().drawings,
        diagrams: () => later.projects().diagrams
    };
    const open = new OpenProjects({
        describe: projectOf,
        opened: (project) => events.projectOpened(project),
        closed: (projectId) => events.projectClosed(projectId)
    });
    const host = new ExtensionHost({
        clock: seams.clock,
        store: new ExtensionStore(home, undefined, seams.builtIns),
        projectOf: async (projectId) => (index().folderOf(projectId) === null ? null : projectOf(projectId)),
        openProjects: () => open.list(),
        developmentRoots: seams.developmentExtensions,
        machine,
        linuxRuntime: async (wanted) => linuxRuntimes.describe(linuxArchOf(wanted)),
        followed: () => events.followGit(),
        launchesChanged: (_id, _source, projectId) => launchSources.told(projectId),
        started: (id) => launchSources.extensionStarted(id),
        providersChanged: (id) => {
            launchSources.extensionChanged(id);
            // Without starting anything: a process that just ended must not come back for a list.
            void uiSources.refresh(false);
            void agentProviders.refresh(false);
            void events.extensionChanged(id);
        },
        agentsDescribed: () => void agentProviders.refresh(false),
        // Saved like one a person added, so it is listed in Settings and held when its file changes.
        addLanguageServer: async (id, server) => {
            const input = CustomLanguageServerInputSchema.safeParse({ args: [], ...server, id: undefined });

            if (!input.success) {
                throw new ExtensionRefusal('invalid-input', `languageServers.add takes another shape: ${input.error.issues[0]?.message ?? 'invalid'}`);
            }

            await later.language().host.customSaveFor(id, input.data);
        },
        removeLanguageServers: async (id) => later.language().host.customRemoveOwned(id),
        languageServerOwners: () => later.language().host.customOwners()
    });
    const events: ExtensionProjectEvents = new ExtensionProjectEvents({
        host,
        projectOfNode,
        folderOf: (projectId) => index().folderOf(projectId),
        openProjects: () => open.ids(),
        holdersOf: (projectId) => later.projects().store.holdersOf(projectId),
        git: () => later.git().statuses
    });
    const launchSources: LaunchSources = new LaunchSources({
        host: {
            list: (project) => host.launchSources(project),
            watch: (extension, source, project, watch) => host.watchLaunchSource(extension, source, project, watch)
        },
        projectOf: async (projectId) => (index().folderOf(projectId) === null ? null : projectOf(projectId)),
        changed: (projectId) => later.launches().store.sourcesChanged(projectId)
    });
    const machineSources = new MachineSources({
        host: {
            list: (project) => host.machineSources(project),
            start: (extension, source, project, candidate, hooks) => host.machineStart(extension, source, project, candidate, hooks)
        },
        projectOf: async (projectId) => {
            if (hostFolders !== null) {
                const named = hostFolders.get(projectId);

                return named === null ? null : { id: named.id, name: named.name, folder: named.folder };
            }

            return index().folderOf(projectId) === null ? null : projectOf(projectId);
        },
        approvals: {
            has: (folder, nodeId, command) => later.stores().commandApprovals.has(folder, nodeId, command),
            approve: (folder, nodeId, command) => later.stores().commandApprovals.approve(folder, nodeId, command)
        },
        run: seams.machineSteps,
        env: seams.env,
        cwdOf: async (folder, cwd) => (cwd === undefined ? folder : insideProject(folder, cwd, worktreePaths)),
        joins: hostRole ? { kind: 'named' } : { kind: 'own', account: async () => (await later.machine().auth.accountBinding())?.id ?? null },
        // The quiet machine dials no broker by design, which says nothing of the one the app reaches machines through,
        // so a machine it starts takes the broker the app's own environment names, or the default.
        reach: hostRole
            ? () => ({})
            : () => {
                  const { brokerSwitch } = later.network();

                  return reachEnv(brokerSwitch.dialUrl, brokerSwitch.describe().brokerUrl);
              }
    });
    const notificationChannels = new NotificationChannels(
        {
            list: () => host.notificationChannels(),
            deliver: (extension, channel, notification) => host.deliverNotification(extension, channel, notification)
        },
        join(home, 'extension-notification-channels.json')
    );
    const uiSources: ExtensionUiSources = new ExtensionUiSources(
        {
            list: (start) => host.uiSources(start),
            read: (extension, source, args, project) => host.readUiSource(extension, source, args, project)
        },
        async (projectId) => (index().folderOf(projectId) === null ? null : projectOf(projectId))
    );
    const agentProviders: ExtensionAgentProviders = new ExtensionAgentProviders({
        list: (start) => host.agentProviders(start),
        providers: {
            add: (provider) => later.providers().providers.add(provider),
            remove: (kind) => later.providers().providers.remove(kind),
            invalidate: (kind) => later.providers().providers.invalidate(kind)
        }
    });
    return {
        host,
        events,
        terminals,
        exits,
        problems,
        launchSources,
        machineSources,
        hostFolders,
        notificationChannels,
        uiSources,
        agentProviders,
        projectOpened: (projectId) => {
            if (open.has(projectId)) {
                return;
            }

            // A chat's prompt names the sources without waiting, so they are asked for once a project is on screen.
            void uiSources.refresh(true);
            // A picker lists an agent only once its extension described it, which takes its process.
            void agentProviders.refresh(true);

            open.open(projectId);
        },
        projectClosed: (projectId) => {
            open.close(projectId);
            problems.dropProject(projectId);
        },
        terminalProfiles: async (projectId) => host.terminalProfiles(await projectOf(projectId)),
        profileStart: async (sessionId, cwd) => {
            const profile = terminals.get(sessionId)?.profile;
            const projectId = terminals.get(sessionId)?.projectId;

            if (profile === undefined || projectId === undefined) {
                return null;
            }

            try {
                const project = await projectOf(projectId);
                const described = await host.profileSpawn(profile.extension, profile.id, { project, cwd });

                return {
                    exec: [described.command, ...(described.args ?? [])].map(shellQuoteAlways).join(' '),
                    ...(described.env === undefined ? {} : { env: described.env }),
                    ...(described.cwd === undefined ? {} : { cwd: await insideProject(project.folder, described.cwd, worktreePaths) })
                };
            } catch (e) {
                return { notice: `Ruimte: ${profile.extension} did not start this terminal, so it is a plain shell. ${errorText(e)}` };
            }
        },
        readChat,
        chatChanges,
        chatDocument: (chatId, tail) => later.agents().context.chatDocument(chatId, tail),
        nodeText: async (extension, nodeId) => {
            const canvas = index().canvasOf(nodeId);
            const projectId = projectOfNode(nodeId);
            const node = canvas === null ? undefined : ownNodesOf({ views: [canvas] }, extension, undefined).find(({ id }) => id === nodeId);

            if (node === undefined || projectId === null) {
                return null;
            }

            const parts = await host.nodeContext(extension, node, await projectOf(projectId));

            return Array.isArray(parts) ? parts.map((part: { text?: string }) => part.text ?? '').join('\n') : typeof parts === 'string' ? parts : null;
        },
        handlerDeps: () => ({
            events,
            viewsOf: (projectId) => index().viewsOf(projectId),
            folderOf: (projectId) => index().folderOf(projectId),
            readSource: projects.readSource,
            ...promptRunner(),
            terminalProfiles: async (projectId) => host.terminalProfiles(await projectOf(projectId)),
            notificationChannels,
            projectOf,
            projectHeldBy: async (clientId, projectId) =>
                (await later.projects().store.heldBy(clientId, projectId)) && index().folderOf(projectId) !== null ? projectOf(projectId) : null,
            databaseQuery: databases.query
        })
    };
}
