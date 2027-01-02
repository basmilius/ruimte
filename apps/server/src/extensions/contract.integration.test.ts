import { afterAll, afterEach, beforeAll } from 'bun:test';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { ChatProvider } from '@adecore/agents/providers';
import { ManualClock } from '@adecore/agents/testing';
import {
    ExtensionMessageEventSchema,
    ExtensionNotificationEventSchema,
    extensionAgentKind,
    extensionProjectPath,
    ProjectViewSchema,
    type ExtensionActionName,
    type ProjectContent,
    type Worktree
} from '@ruimte/contracts';
import { extensionActionOutputToWire, textInLanguage } from '@ruimte/contracts/extension-client';
import { machineSettingKey, nodeDataVersion, projectSettingKey } from '@ruimte/contracts/extension-storage';
import { assertOpenToGit, worldFiles } from '../../../../extensions/poc/contract/contract/files.ts';
import { HOLDS, projectContract, type ActionAnswers } from '../../../../extensions/poc/contract/contract/project.ts';
import { playedAgent, serverContract, serverProjectWorld, ID, type OpenServerWorld } from '../../../../extensions/poc/contract/contract/server.ts';
import type { LanguageServer } from '../../../../packages/extension/server';
import { extensionActionCall } from '../actions/context.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import { initRepo, testWorktrees } from '../git/test-repo.ts';
import type { DiagramStore } from '../projects/diagram-store.ts';
import type { DrawingStore } from '../projects/drawing-store.ts';
import { markDrawnChat } from '../projects/drawn-chat.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, type TestDaemon } from '../testing/test-daemon.ts';
import { ExtensionAgentProviders } from './agent-providers.ts';
import type { ExtensionActionsPort, ExtensionChatsPort, ProjectCallMachine } from './calls/call.ts';
import { extensionChatStarter } from './extension-chat.ts';
import { ExtensionHost, NODE_FILES, type ExtensionProject } from './extension-host.ts';
import { extensionNodes } from './extension-nodes.ts';
import { isClosedToExtensions } from './file-rules.ts';
import { linuxArchOf } from './linux-runtime.ts';
import { outputOf } from './machine-actions.ts';
import { heldProcesses, heldUsage } from './machine-readings-test-helpers.ts';
import { buildExtension, packExtension } from './pack.ts';
import { terminalStopRefusal, terminalWriteRefusal } from './policy.ts';
import { ExtensionProblems } from './problems.ts';
import { projectAgents } from './project-agents.ts';
import { ExtensionProjectEvents } from './project-events.ts';
import type { ExtensionFilesPort } from './project-files.ts';
import type { ExtensionGitPort } from './project-git.ts';
import { ExtensionRefusal, extensionFailureOf } from './refusal.ts';
import { ExtensionStore } from './store.ts';
import { TerminalExits } from './terminal-exits.ts';
import { ExtensionTerminals, extensionTerminalOpener, withoutTerminal } from './terminals.ts';

const PROBE = join(import.meta.dir, '..', '..', '..', '..', 'extensions', 'poc', 'contract');
// Git names a worktree by its real path, and the temp folder of macOS is behind a link.
const root = realpathSync(mkdtempSync(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'ruimte-extension-contract-')));
const hosts: ExtensionHost[] = [];
// The terminals a person has open in the project, one for each world of the scenario that runs.
const terminals: string[] = [];
let worlds = 0;
let projects: ProjectStore;
let projectId: string;
let projectFolder: string;
let daemon: TestDaemon;

// One daemon of fake CLIs behind every world, so a chat start goes the way the machine's own does.
beforeAll(async () => {
    const folder = join(root, 'project');

    // The files a scenario seeds are in memory, and a view of one is made by the machine's own action, which looks on the disk. A
    // chat in a worktree gets a real one, since the start of an agent is what makes it.
    await initRepo(folder, { 'notes.md': 'Hello' });
    projects = new ProjectStore(join(root, 'daemon'), projectLinks(), projectOverlays(join(root, 'daemon')));

    const opened = await projects.openProject({ folder });

    await projects.save(opened.summary.projectId, opened.document.rev, { name: 'Shop', color: '#123456', views: [] } as ProjectContent);
    projects.release(opened.summary.projectId);
    projectId = opened.summary.projectId;
    projectFolder = folder;
    daemon = await bootTestDaemon({
        home: join(root, 'daemon'),
        store: projects,
        clock: new ManualClock(),
        worktrees: testWorktrees(join(root, 'daemon'))
    });
});

afterEach(() => {
    hosts.splice(0).forEach((host) => host.stopAll());
    terminals.length = 0;
});
afterAll(async () => {
    await daemon.stop();
    projects.closeAll();
    rmSync(root, { recursive: true, force: true });
});

/*
 * The files of the project in memory, behind the port the machine's own reads go through, so a change is told the moment
 * a scenario writes it and no watcher of the disk decides when. `project-files.test.ts` holds the real port.
 */
function memoryFiles(folder: string): { port: ExtensionFilesPort; write(path: string, text: string): void } {
    const watches = new Map<string, { path: string; changed(paths: string[] | null): void }>();
    const placed = (path: string): string => {
        const full = extensionProjectPath(folder, path);

        if (full === null) {
            throw new ExtensionRefusal('outside-project', `${path} is outside the project folder`);
        }

        return relative(folder, full);
    };
    const readable = (path: string): string => {
        const key = placed(path);

        if (isClosedToExtensions(key)) {
            throw new ExtensionRefusal('refused', `${path} is the state of a repository or of Ruimte, which no extension reads or writes`);
        }

        return key;
    };
    const files = worldFiles(
        new Map(),
        (code, message) => new ExtensionRefusal(code, message),
        (path) => {
            for (const watch of [...watches.values()]) {
                if (watch.path === '' || watch.path === path || path.startsWith(`${watch.path}/`)) {
                    watch.changed([path]);
                }
            }
        }
    );

    return {
        port: {
            readText: async (_projectId, path) => {
                const { bytes, version } = files.read(placed(path));

                return { text: new TextDecoder().decode(bytes), version };
            },
            readBytes: async (_projectId, path) => files.read(placed(path)),
            check: async (_projectId, path) => files.kindOf(placed(path)),
            writeText: async (_projectId, path, text, version) => files.write(placed(path), new TextEncoder().encode(text), { replace: true, version }),
            writeBytes: async (_projectId, path, bytes, options) => files.write(placed(path), bytes, options),
            find: async (_projectId, { folder: under = '.', ...options }) => files.find(placed(under), options),
            search: async (_projectId, text, { folder: under = '.' }) => files.search(text, placed(under)),
            createFolder: async (_projectId, path) => files.createFolder(placed(path)),
            rename: async (_projectId, path, to) => files.rename(placed(path), placed(to)),
            remove: async (_projectId, path) => files.remove(placed(path)),
            list: async (_projectId, listed) => ({ entries: files.list(placed(listed)), truncated: false }),
            watch: async (extensionId, watch, _projectId, path, changed) => void watches.set(`${extensionId}:${watch}`, { path: readable(path), changed }),
            unwatch: (extensionId, watch) => void watches.delete(`${extensionId}:${watch}`),
            unwatchAll: (extensionId) => {
                for (const key of [...watches.keys()].filter((each) => each.startsWith(`${extensionId}:`))) {
                    watches.delete(key);
                }
            }
        },
        write: (path, text) => void files.put(path, new TextEncoder().encode(text))
    };
}

/* The repository of `HOLDS`, which tells `changed` of each write. `project-git.integration.test.ts` holds the real port. */
function repositoryOf(changed: (call: string, what: unknown) => void): ExtensionGitPort {
    // Held to the project as the machine's own port holds it, before git runs.
    const write = (repository: string, call: string, what: unknown): void => {
        if (extensionProjectPath(projectFolder, repository) === null) {
            throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
        }

        changed(call, what);
    };
    const contents = (paths: readonly string[]): void => assertOpenToGit(projectFolder, paths, (code, message) => new ExtensionRefusal(code, message));

    return {
        status: async () => HOLDS.status,
        repositories: async () => HOLDS.repositories,
        async diff(_folder, _repository, path) {
            contents([path]);

            return HOLDS.diff;
        },
        // A client opens a diff, which `server/` has no call for.
        async checkDiff() {
            throw new Error('Nothing here opens a diff');
        },
        log: async () => HOLDS.log,
        refs: async () => HOLDS.refs,
        tags: async () => HOLDS.tags,
        async blob(_folder, _repository, path) {
            contents([path]);

            return HOLDS.blob;
        },
        compare: async () => HOLDS.compare,
        async stage(_folder, repository, paths) {
            contents(paths);
            write(repository, 'git.stage', paths);
        },
        async unstage(_folder, repository, paths) {
            contents(paths);
            write(repository, 'git.unstage', paths);
        },
        async commit(_folder, repository, message, paths) {
            contents(paths ?? []);
            write(repository, 'git.commit', { message, paths });

            return HOLDS.commit;
        },
        fetch: async (_folder, repository) => write(repository, 'git.fetch', undefined),
        async createBranch(_folder, repository, name) {
            write(repository, 'git.createBranch', name);

            return HOLDS.branch.commit;
        },
        async createWorktree(_place, repository, branch) {
            const { created, absolutePath: path } = HOLDS.worktree;

            write(repository, 'worktrees.create', branch);

            return { worktree: { branch, path } as Worktree, repository, created };
        }
    };
}

/* The canvas `probe-view` put back as the contract describes it for each world. */
async function seedProject(): Promise<void> {
    const extensionNode = (id: string, extension: string) =>
        ({ kind: 'extension', id, extension, type: 'probe', title: 'Probe', x: 0, y: 0, w: 320, h: 200, data: { count: 1 } }) as const;
    const view = ProjectViewSchema.parse({
        id: 'probe-view',
        kind: 'canvas',
        name: 'Probe',
        nodes: [
            extensionNode('probe-1', ID),
            extensionNode('other-1', 'acme.other'),
            { kind: 'chat', id: 'chat-1', title: 'Chat', x: 400, y: 0, w: 320, h: 200 },
            ...terminals.map((id) => ({ kind: 'terminal', id, title: 'Shell', x: 800, y: 0, w: 320, h: 200 }))
        ],
        texts: [],
        edges: []
    });

    await projects.mutate(projectId, (content) => ({
        content: { ...content, views: [...content.views.filter((each) => each.id !== view.id), view] },
        result: null
    }));
}

/* The actions of the catalog on the machine's own project, with the ones a scenario scripts answered as the machine writes them. */
function scriptedActions(scripted: ActionAnswers): ExtensionActionsPort {
    const callOf = (id: string, project: string) =>
        extensionActionCall(daemon.host, { projectId: project, folder: projectFolder, standing: 'outside', canvasId: null }, id);

    return {
        execute: async (id, project, name, input) => outputOf(await serverActions.execute(name, input, callOf(id, project))),
        run: async (_id, _project, action, input) => {
            const run = scripted[action as ExtensionActionName];

            if (run === undefined) {
                throw new Error(`No ${action} here`);
            }

            return extensionActionOutputToWire(action as ExtensionActionName, run(input));
        }
    };
}

/* The chats of `HOLDS` as the machine's own chats, plans and search answer them. */
const heldChats: Omit<ExtensionChatsPort, 'list' | 'read' | 'start' | 'run' | 'stream' | 'state'> = {
    send: async () => ({ turnId: HOLDS.sent.turn.id, queued: HOLDS.sent.queued }),
    stop: () => undefined,
    unqueue: () => true,
    configure: () => undefined,
    compact: () => undefined,
    fork: async () => ({ nodeId: HOLDS.fork.id }),
    summarize: async () => ({ turnId: HOLDS.summarized.turn.id }),
    turnDiff: async () => ({
        ...HOLDS.turnDiff,
        // The machine holds the text of every file, also of one an extension never reads.
        files: HOLDS.turnDiff.files.map(({ change: _change, ...file }) => ({ ...file, diff: file.diff || '+{}\n', kind: 'update' as const }))
    }),
    search: async () => ({
        hits: HOLDS.found.matches.map(({ chat, item, author, snippet, start, length, at }) => ({
            chatId: chat.id,
            itemId: item,
            author,
            snippet,
            matchStart: start,
            matchLength: length,
            createdAt: at
        })),
        chats: HOLDS.found.matches.map(({ chat, title }) => ({ chatId: chat.id, title })),
        searched: 2,
        failed: HOLDS.found.unread.map(({ id }) => ({ chatId: id, title: 'Gone', reason: 'Not readable' })),
        truncated: HOLDS.found.truncated,
        cancelled: false
    }),
    plans: async () => [
        {
            id: HOLDS.plan.id,
            rev: 1,
            createdAt: new Date(HOLDS.plan.createdAt).toISOString(),
            meta: { title: HOLDS.plan.title, kind: 'steps', status: HOLDS.plan.status, checks: 'agent' },
            items: [
                { type: 'step', id: 'step-1', title: 'Read', state: 'done', note: 'Read it' },
                { type: 'step', id: 'step-2', title: 'Write' }
            ]
        }
    ]
};

/*
 * The machine's own host with `poc.contract` under these permissions, in a process of its own: packed and installed,
 * or linked as `ruimte extension dev` links it when its manifest uses a proposed part, which an install refuses.
 * Its terminals are sessions of the daemon on fake PTYs, opened and typed into by the machine's own rules.
 */
const openWorld: OpenServerWorld = async (
    permissions,
    { provenance, language = 'en', actions: scripted = {}, changed = () => undefined, ...provided } = {}
) => {
    worlds += 1;

    // The machine sends a title in every language its pack has it in, and the client shows the one a person reads.
    const titleOf = ({ title, titles }: { title: string; titles?: Record<string, string> | undefined }): string => textInLanguage(title, titles, language);

    const folder = join(root, `probe-${worlds}`);
    const manifest = JSON.parse(readFileSync(join(PROBE, 'manifest.json'), 'utf8')) as object;
    const linked = provenance !== 'installed' && (provided.provides !== undefined || provided.proposed !== undefined);
    const personTerminal = `shell-${worlds}`;
    const records = new ExtensionTerminals();
    const exits = new TerminalExits(({ extension, nodeId, exitCode }) =>
        host.forwardEvent('terminal.exited', { project: { id: projectId }, terminal: { id: nodeId }, exitCode }, extension)
    );

    for (const part of ['server', 'locales']) {
        cpSync(join(PROBE, part), join(folder, part), { recursive: true });
    }

    writeFileSync(join(folder, 'manifest.json'), JSON.stringify({ ...manifest, permissions, ...provided }));

    const store = new ExtensionStore(join(root, `home-${worlds}`));
    const openTerminal = extensionTerminalOpener({
        projects: daemon.host.projects,
        terminals: records,
        folderOf: (id) => projects.index.folderOf(id),
        worktreePaths: async () => [],
        nodeSize: () => ({ w: 560, h: 360 }),
        // As the daemon's own wiring starts a session for a node with a profile: with the program its extension describes.
        start: async (nodeId, cwd, command) => {
            const profile = records.get(nodeId)?.profile;
            const described =
                profile === undefined
                    ? null
                    : await host.profileSpawn(profile.extension, profile.id, { project: { id: projectId, name: 'Shop', folder: projectFolder }, cwd });

            exits.started(nodeId, records.get(nodeId));
            await daemon.sessions.create({
                sessionId: nodeId,
                cwd,
                cols: 80,
                rows: 24,
                ...(command === undefined ? {} : { exec: command, profiled: true }),
                ...(described === null ? {} : { exec: described.command, env: described.env ?? {} })
            });
        }
    });
    const project = { id: projectId, name: 'Shop', folder: projectFolder };
    const files = memoryFiles(projectFolder);

    terminals.push(personTerminal);
    await seedProject();

    const problems = new ExtensionProblems({ folderOf: (id) => projects.index.folderOf(id), holders: () => [] });
    // Whether a client has the project open, as the last `projectIs` said.
    let opened = false;
    const launchChanges = new Map<string, number>();
    const languageServers = new Map<string, LanguageServer>();
    // The probe lists its models before it says what its agent is, so that comes a moment after its process is up.
    const agentDescribed = Promise.withResolvers<void>();
    const offered = new Map<string, ChatProvider>();
    const agents = new ExtensionAgentProviders({
        list: (start) => host.agentProviders(start),
        providers: { add: (provider) => void offered.set(provider.kind, provider), remove: (kind) => void offered.delete(kind), invalidate: () => undefined }
    });
    const actions = scriptedActions(scripted);
    let stoppedStreams = 0;
    // A chat an extension started works from then on, and `chat-1` waits idle.
    const startedChats = new Map<string, string>();
    const stoppedChats = new Set<string>();
    const startChat = extensionChatStarter({
        host: daemon.host,
        actions: serverActions,
        folderOf: (id) => projects.index.folderOf(id),
        projectOfFolder: (place) => projects.index.projectOfFolder(place),
        pickedMode: () => undefined,
        markDrawn: (id, viewId, extensionId) => markDrawnChat(projects, id, viewId, extensionId)
    });
    const machine: ProjectCallMachine = {
        projects: () => ({
            folderOf: (id) => projects.index.folderOf(id),
            content: (id) => projects.read(id),
            projectOfNode: (nodeId) => projects.index.locate(nodeId)?.projectId ?? null,
            readSource: async () => 'The thread'
        }),
        actions: () => actions,
        files: () => files.port,
        git: () => repositoryOf(changed),
        nodes: () =>
            extensionNodes({
                folderOf: (id) => projects.index.folderOf(id),
                mutate: (id, apply) => projects.mutate(id, apply)
            }),
        agents: () => ({
            list: async (id) => {
                const idle = { status: 'idle' as const, provider: 'claude', requests: [], activeTurnId: null };

                return projectAgents({
                    nodes: projects.index.sessionNodes(id),
                    titleOf: (nodeId) => projects.index.titleFor(nodeId) ?? '',
                    chats: new Map([
                        ['chat-1', idle],
                        ...[...startedChats.keys()].map(
                            (chatId) => [chatId, stoppedChats.has(chatId) ? idle : { ...idle, status: 'running' as const, activeTurnId: 'turn-1' }] as const
                        )
                    ]),
                    terminals: new Map(daemon.sessions.list().map(({ sessionId, agent }) => [sessionId, agent ?? null]))
                });
            }
        }),
        chats: () => ({
            list: async () => [{ id: 'chat-1', provider: 'claude', status: 'idle', model: null, cwd: '/work' }],
            read: async (_chat, since) =>
                since === undefined ? { text: 'The thread', seq: 4, whole: true } : { text: `After ${since}`, seq: 4, whole: false },
            start: async (...args) => {
                const started = await startChat(...args);

                startedChats.set(started.nodeId, args[0]);

                return started;
            },
            run: async (_folder, { prompt }) => ({ text: `Answer to ${prompt}` }),
            stream: async (_folder, { prompt }, chunk, signal) => {
                for await (const text of playedAgent(prompt, signal, () => (stoppedStreams += 1))) {
                    chunk(text);
                }
            },
            ...heldChats,
            stop: (chatId) => void stoppedChats.add(chatId),
            state: async (chatId) => ({
                working: startedChats.has(chatId) && !stoppedChats.has(chatId),
                startedBy: startedChats.get(chatId) ?? null,
                forkOf: 'chat-0'
            })
        }),
        terminals: () => ({
            open: openTerminal,
            read: async () => 'The screen',
            write: async (id, nodeId, text) => {
                const refused = terminalWriteRefusal(id, nodeId, records.get(nodeId), daemon.sessions.awaitsPerson(nodeId));

                if (refused !== null) {
                    throw new ExtensionRefusal(refused.code, refused.message);
                }

                daemon.sessions.write(nodeId, text);
            },
            stop: async (id, nodeId) => {
                const refused = terminalStopRefusal(id, nodeId, records.get(nodeId));

                if (refused !== null) {
                    throw new ExtensionRefusal(refused.code, refused.message);
                }

                if (daemon.sessions.live(nodeId) === undefined) {
                    return false;
                }

                exits.ended(nodeId, null);
                await daemon.sessions.kill(nodeId);

                return true;
            },
            close: async (id, inProject, nodeId, check) => {
                const refused = terminalStopRefusal(id, nodeId, records.get(nodeId));

                if (refused !== null) {
                    throw new ExtensionRefusal(refused.code, refused.message);
                }

                check();
                exits.ended(nodeId, null);
                await daemon.sessions.kill(nodeId);
                await projects.mutate(inProject, (content) => ({ content: withoutTerminal(content, nodeId), result: undefined }));
            }
        }),
        problems: () => problems,
        databases: () => ({ connections: async () => HOLDS.connections, query: async () => HOLDS.rows }),
        processes: () => heldProcesses(projectId),
        usage: () => heldUsage(projectId),
        drawings: () => daemon.host.drawings as DrawingStore,
        diagrams: () => daemon.host.diagrams as DiagramStore
    };
    const appends: Promise<void>[] = [];
    const host: ExtensionHost = new ExtensionHost({
        store,
        files: {
            ...NODE_FILES,
            append: (file, text) => {
                const append = NODE_FILES.append(file, text);

                appends.push(append);

                return append;
            }
        },
        projectOf: async () => project,
        openProjects: async () => (opened ? [project] : []),
        machine,
        linuxRuntime: async (wanted) => {
            const arch = linuxArchOf(wanted, 'arm64');

            return {
                version: '1.0.0',
                folder: `/runtimes/linux-${arch}`,
                step: { title: 'Get Ruimte for Linux', spawn: { command: 'ruimte', args: ['linux-runtime', arch] } }
            };
        },
        launchesChanged: (_id, source) => void launchChanges.set(source, (launchChanges.get(source) ?? 0) + 1),
        agentsDescribed: () => agentDescribed.resolve(),
        // Under its name, as the machine's own list keeps one (`CustomLanguageServers.saveFor`).
        addLanguageServer: async (_id, server) => void languageServers.set((server as LanguageServer).name, server as LanguageServer)
    });
    const emitted: { name: string; payload?: unknown }[] = [];
    const notified: { title: string; body: string; opens: string | null }[] = [];

    // As a client hears it: the event crosses as JSON and is read by its schema.
    host.subscribe(`contract-${worlds}`, ({ event, payload }) => {
        if (event === 'extension.message') {
            const { name, payload: said } = ExtensionMessageEventSchema.parse(JSON.parse(JSON.stringify(payload)));

            emitted.push(said === undefined ? { name } : { name, payload: said });
        } else if (event === 'extension.notification') {
            const { title, titles, body, viewId, nodeId, panel } = ExtensionNotificationEventSchema.parse(JSON.parse(JSON.stringify(payload)));

            notified.push({ title: titleOf({ title, titles }), body, opens: nodeId ?? viewId ?? panel ?? null });
        }
    });
    hosts.push(host);

    // A write to the project tells of its nodes as on the machine, to the host of this world rather than the daemon's own.
    const events = new ExtensionProjectEvents({
        host,
        projectOfNode: (nodeId) => projects.index.locate(nodeId)?.projectId ?? null,
        folderOf: (id) => projects.index.folderOf(id),
        openProjects: () => [],
        holdersOf: () => [],
        git: () => ({ subscribe: () => () => undefined, watch: async () => undefined, unwatch: () => undefined })
    });

    projects.index.onViews = (id, before, after) => events.viewsChanged(id, before, after);

    if (linked) {
        await host.linked((await buildExtension(folder)).outdir);
    } else {
        await host.install(readFileSync((await packExtension(folder)).path).toString('base64'));
    }

    await daemon.sessions.create({ sessionId: personTerminal, cols: 80, rows: 24, cwd: projectFolder });

    let caller: ExtensionProject | null = project;
    const call = async (method: string, ...args: unknown[]) => {
        try {
            return { ok: true as const, value: await host.call(ID, method, args, caller, language) };
        } catch (e) {
            const { code, message } = extensionFailureOf(e);

            return { ok: false as const, error: { code: code === 'invalid-input' ? 'failed' : code, message } };
        }
    };

    return {
        project: projectId,
        call,
        from: (named) => {
            // One without a folder reaches no process of an extension.
            caller = named === null || named.folder === null ? null : { ...named, folder: named.folder };
        },
        chooses: async (key, value, of) => {
            // A client writes what a person chose, once the process runs that hears of it.
            await call('heard');
            await host.storageSet(ID, of === undefined ? machineSettingKey(key) : projectSettingKey(of, key), value);
        },
        fire: (name, payload) => {
            const { terminal, exitCode } = payload as { terminal?: { id: string }; exitCode?: number };

            // One of its own ends as the machine says it; any other is only told of.
            if (name === 'terminal.exited' && terminal !== undefined && daemon.sessions.live(terminal.id) !== undefined) {
                daemon.adapter.forSession(terminal.id).exit(exitCode ?? 0);
                exits.ended(terminal.id, exitCode ?? 0);

                return;
            }

            host.forwardEvent(name, { project: { id: projectId }, ...payload });
        },
        chatChanged: (chatId, seq, item) => host.forwardEvent('chat.event', { project: { id: projectId }, chat: { id: chatId }, seq, change: 'item', item }),
        // The call after it waits until this process ended, then starts another.
        stopProcess: async () => host.stopAll(),
        async tool(id, input, caller) {
            // A tool is listed once its process said so, which it does as it starts.
            await call('heard');

            return host.runAgentTool(`${ID}/${id}`, input, { caller, projectId });
        },
        emitted: async () => emitted,
        notified: async () => notified,
        streamsStopped: async () => stoppedStreams,
        personTerminal,
        typed: async (terminal) => (daemon.sessions.get(terminal) === undefined ? '' : daemon.adapter.forSession(terminal).typed),
        variable: async (terminal, name) => daemon.adapter.forSession(terminal).options.env[name],
        waits: async (terminal) => {
            const token = daemon.adapter.forSession(terminal).options.env.RUIMTE_HOOK_TOKEN as string;

            await daemon.sessions.applyHook('claude', token, { session_id: `conversation-${terminal}`, hook_event_name: 'UserPromptSubmit' });
            await daemon.sessions.applyHook('claude', token, {
                session_id: `conversation-${terminal}`,
                hook_event_name: 'Notification',
                notification_type: 'permission_prompt',
                message: 'Claude needs your permission to use Bash'
            });
        },
        profile: async (id) => {
            // The menu lists a profile before the process of its extension runs, which is what names it.
            await call('heard');

            const listed = (await host.terminalProfiles(project)).find((profile) => profile.id === id);

            if (listed === undefined) {
                throw new Error(`${ID} lists no terminal profile ${id}`);
            }

            return titleOf(listed);
        },
        launchFailure: async (source) => (await host.launchSources(project)).failures.find((failure) => failure.source === source)?.said?.title ?? null,
        launches: async (source) => {
            const listed = (await host.launchSources(project)).listings.find((listing) => listing.source === source);

            if (listed === undefined) {
                throw new Error(`${ID} lists no launch source ${source}`);
            }

            await host.watchLaunchSource(ID, source, project, true);

            return { title: titleOf(listed), launches: listed.launches };
        },
        languageServers: async () => [...languageServers.values()],
        nodeContext: async (type, data) =>
            (await host.nodeContext(
                ID,
                { id: 'probe-1', type, title: 'Probe', data, version: nodeDataVersion(data), dataVersion: 1, view: { id: 'probe-view' } },
                project
            )) as { text: string }[],
        launchChanges: async (source) => launchChanges.get(source) ?? 0,
        unfollowLaunches: (source) => host.watchLaunchSource(ID, source, project, false),
        machines: async (source) => {
            const listed = (await host.machineSources(project)).find((listing) => listing.source === source);

            if (listed === undefined) {
                throw new Error(`${ID} lists no machine source ${source}`);
            }

            return { title: titleOf(listed), candidates: listed.candidates };
        },
        machineStart: async (source, candidate, stopped) => {
            const stop = new AbortController();
            const reports: string[] = [];
            const place = (await host.machineSources(project)).flatMap((listing) => listing.candidates).find((listed) => listed.id === candidate);

            if (place === undefined) {
                throw new Error(`${source} lists no place ${candidate}`);
            }

            if (stopped) {
                stop.abort();
            }

            try {
                const start = await host.machineStart(ID, source, project, place, { report: (line) => reports.push(line), signal: stop.signal });

                return { start, reports, failure: null };
            } catch (e) {
                return { start: null, reports: [], failure: (e as Error).message };
            }
        },
        composer: async () => {
            const offered = await host.composerItems(project);

            return {
                references: offered.references.map(({ extension: _extension, title, titles, ...thing }) => ({ ...thing, title: titleOf({ title, titles }) })),
                commands: offered.commands.map(({ name, description, descriptions }) => ({
                    name,
                    description: textInLanguage(description, descriptions, language)
                }))
            };
        },
        pick: (reference, item) => host.readReference(ID, reference, item, project),
        slash: (name, args) => host.expandCommand(ID, name, args, project),
        // As the machine's wiring offers it: the provider the registry is handed once the extension's process described it.
        agent: async (id) => {
            if (!(await host.agentProviders(true)).some((listed) => listed.extension === ID && listed.id === id)) {
                throw new Error(`${ID} supplies no agent ${id}`);
            }

            await agentDescribed.promise;
            await agents.refresh(false);

            const described = (await host.agentProviders(false)).find((listed) => listed.id === id)?.described;
            const provider = offered.get(extensionAgentKind(ID, id) ?? '');

            if (provider === undefined || described === null || described === undefined) {
                throw new Error(`${ID} supplies no agent ${id}`);
            }

            return {
                kind: provider.kind,
                name: provider.name,
                command: [...provider.command],
                env: described.spawn.env ?? {},
                models: provider.catalog.list().map((model) => ({ id: model.slug, name: model.name }))
            };
        },
        uiSource: async (id) => {
            const listed = (await host.uiSources(true)).find((source) => source.extension === ID && source.id === id);

            if (listed === undefined) {
                throw new Error(`${ID} supplies no UI source ${id}`);
            }

            return { name: `${ID}/${id}`, ...listed.described };
        },
        readUi: async (id, args) => {
            try {
                return { value: await host.readUiSource(ID, id, args, project) };
            } catch (e) {
                return { failure: (e as Error).message };
            }
        },
        notify: async (channel, body, reason) => {
            const listed = (await host.notificationChannels()).find((each) => each.extension === ID && each.id === channel);

            if (listed === undefined) {
                throw new Error(`${ID} lists no notification channel ${channel}`);
            }

            const notification = { title: 'Agent', body, project: { id: projectId }, node: { id: 'node-1' }, reason };
            const delivered = await host.deliverNotification(ID, channel, notification);

            // The title a process that ran gave it, which the list only knows after the first delivery.
            return { title: titleOf((await host.notificationChannels()).find((each) => each.id === channel) ?? listed), delivered };
        },
        launchIs: (launch, state, exitCode) => host.forwardEvent('launch.status', { project: { id: projectId }, launch: { id: launch }, state, exitCode }),
        projectIs: (open) => {
            opened = open;
            host.forwardEvent(open ? 'project.opened' : 'project.closed', { project: open ? project : { id: projectId } });
        },
        problems: async () =>
            problems.of(projectId).map((file) => ({
                source: file.server.slice(ID.length + 1),
                path: file.path,
                messages: file.problems.map((problem) => problem.message)
            })),
        writeFile: async (path, text) => files.write(path, text),
        logs: async () => {
            // The host answers a call without waiting for what it logged.
            await Promise.all(appends);

            return readFileSync(store.logFile(ID), 'utf8')
                .split('\n')
                .filter((line) => line !== '');
        }
    };
};

serverContract(openWorld);
projectContract(serverProjectWorld(openWorld));
