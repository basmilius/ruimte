import { afterAll, afterEach, beforeAll } from 'bun:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { ChatProvider } from '@adecore/agents/providers';
import { ManualClock } from '@adecore/agents/testing';
import {
    EXTENSION_FIND_DEFAULT_LIMIT,
    ExtensionMessageEventSchema,
    ExtensionNotificationEventSchema,
    extensionAgentKind,
    extensionProjectPath,
    ProjectViewSchema,
    type ExtensionActionName,
    type GitBlobResult,
    type GitCompareResult,
    type GitDiffResult,
    type GitLogResult,
    type GitRefsResult,
    type GitStatus,
    type ProjectContent,
    type Worktree
} from '@ruimte/contracts';
import { extensionActionOutputToWire, textInLanguage } from '@ruimte/contracts/extension-client';
import { worldFiles } from '../../../../extensions/poc/contract/contract/files.ts';
import { HOLDS, projectContract, type ActionAnswers } from '../../../../extensions/poc/contract/contract/project.ts';
import { playedAgent, serverContract, serverProjectWorld, ID, type OpenServerWorld } from '../../../../extensions/poc/contract/contract/server.ts';
import { extensionActionCall } from '../actions/context.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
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
import { ExtensionHost } from './extension-host.ts';
import { extensionNodes } from './extension-nodes.ts';
import { findsFile, isClosedToExtensions } from './file-rules.ts';
import { linuxArchOf } from './linux-runtime.ts';
import { outputOf } from './machine-actions.ts';
import { heldProcesses, heldUsage } from './machine-readings-test-helpers.ts';
import { buildExtension, packExtension } from './pack.ts';
import { terminalStopRefusal, terminalWriteRefusal } from './policy.ts';
import { ExtensionProblems } from './problems.ts';
import type { ExtensionFilesPort } from './project-files.ts';
import type { ExtensionGitPort } from './project-git.ts';
import { ExtensionRefusal, extensionFailureOf } from './refusal.ts';
import { ExtensionStore } from './store.ts';
import { ExtensionTerminals, extensionTerminalOpener } from './terminals.ts';

const PROBE = join(import.meta.dir, '..', '..', '..', '..', 'extensions', 'poc', 'contract');
const root = mkdtempSync(join(process.env.RUIMTE_INTEGRATION_FIXTURE_ROOT ?? tmpdir(), 'ruimte-extension-contract-'));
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

    mkdirSync(folder, { recursive: true });
    // The files a scenario seeds are in memory, and a view of one is made by the machine's own action, which looks on the disk.
    writeFileSync(join(folder, 'notes.md'), 'Hello');
    projects = new ProjectStore(join(root, 'daemon'), projectLinks(), projectOverlays(join(root, 'daemon')));

    const opened = await projects.openProject({ folder });

    await projects.save(opened.summary.projectId, opened.document.rev, { name: 'Shop', color: '#123456', views: [] } as ProjectContent);
    projects.release(opened.summary.projectId);
    projectId = opened.summary.projectId;
    projectFolder = folder;
    daemon = await bootTestDaemon({ home: join(root, 'daemon'), store: projects, clock: new ManualClock() });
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
    const texts = new Map<string, Uint8Array>();
    // Moves with every write, so a version is the count of writes a file has seen.
    const versions = new Map<string, number>();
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
    const read = (path: string): { bytes: Uint8Array; version: string } => {
        const key = readable(path);
        const bytes = texts.get(key);

        if (bytes === undefined) {
            throw new ExtensionRefusal('not-found', `No file ${path} in the project`);
        }

        return { bytes, version: String(versions.get(key) ?? 0) };
    };
    const store = (path: string, bytes: Uint8Array): string => {
        texts.set(path, bytes);
        versions.set(path, (versions.get(path) ?? 0) + 1);

        for (const watch of [...watches.values()]) {
            if (watch.path === '' || watch.path === path || path.startsWith(`${watch.path}/`)) {
                watch.changed([path]);
            }
        }

        return String(versions.get(path));
    };
    const write = (path: string, contents: Uint8Array, { replace, version }: { replace?: boolean; version?: string }): string => {
        const key = readable(path);

        if (version !== undefined && (!texts.has(key) || String(versions.get(key)) !== version)) {
            throw new ExtensionRefusal('conflict', 'That file changed since it was read');
        }

        if (texts.has(key) && version === undefined && replace !== true) {
            throw new ExtensionRefusal('exists', `${path} is there already`);
        }

        return store(key, contents);
    };

    const moves = worldFiles(texts, (code, message) => new ExtensionRefusal(code, message));

    return {
        port: {
            readText: async (_projectId, path) => {
                const { bytes, version } = read(path);

                return { text: new TextDecoder().decode(bytes), version };
            },
            readBytes: async (_projectId, path) => read(path),
            check: async (_projectId, path) => {
                const key = readable(path);

                if (texts.has(key)) {
                    return 'file';
                }

                return key === '' || [...texts.keys()].some((each) => each.startsWith(`${key}/`)) ? 'directory' : 'missing';
            },
            writeText: async (_projectId, path, text, version) => write(path, new TextEncoder().encode(text), { replace: true, version }),
            writeBytes: async (_projectId, path, bytes, options) => write(path, bytes, options),
            find: async (_projectId, { folder: under = '.', globs, extensions, limit = EXTENSION_FIND_DEFAULT_LIMIT }) => {
                const matched = [...texts.keys()].filter(findsFile({ folder: placed(under), globs, extensions })).sort();

                return { paths: matched.slice(0, limit), truncated: matched.length > limit };
            },
            search: async (_projectId, text) => moves.search(text),
            createFolder: async (_projectId, path) => moves.createFolder(placed(path)),
            rename: async (_projectId, path, to) => moves.rename(placed(path), placed(to)),
            remove: async (_projectId, path) => moves.remove(placed(path)),
            list: async (_projectId, listed) => {
                const key = readable(listed);
                const under = key === '' ? '' : `${key}/`;
                const names = new Map<string, 'file' | 'directory'>();

                for (const path of texts.keys()) {
                    if (path.startsWith(under)) {
                        const [name, ...deeper] = path.slice(under.length).split('/') as [string, ...string[]];

                        names.set(name, deeper.length === 0 ? 'file' : 'directory');
                    }
                }

                return [...names]
                    .toSorted(([left, leftKind], [right, rightKind]) =>
                        leftKind === rightKind ? left.localeCompare(right) : leftKind === 'directory' ? -1 : 1
                    )
                    .map(([name, kind]) => ({ path: join(folder, under, name), name, kind }));
            },
            watch: async (extensionId, watch, _projectId, path, changed) => void watches.set(`${extensionId}:${watch}`, { path: readable(path), changed }),
            unwatch: (extensionId, watch) => void watches.delete(`${extensionId}:${watch}`),
            unwatchAll: (extensionId) => {
                for (const key of [...watches.keys()].filter((each) => each.startsWith(`${extensionId}:`))) {
                    watches.delete(key);
                }
            }
        },
        write: (path, text) => void store(path, new TextEncoder().encode(text))
    };
}

// As git writes an author date, in seconds.
const inSeconds = <Value extends { at: number }>(value: Value): Value => ({ ...value, at: value.at / 1000 });

/* The repository of `HOLDS` in the shapes git's own reads give it, which tells `changed` of each write. */
function repositoryOf(changed: (call: string, what: unknown) => void): ExtensionGitPort {
    const { onlyInFrom, onlyInTo, files, ...compared } = HOLDS.compare;
    const side = ({ commits }: typeof onlyInTo) => ({ commits: commits.map(inSeconds), next: null });
    // Held to the project as the machine's own port holds it, before git runs.
    const write = (repository: string, call: string, what: unknown): void => {
        if (extensionProjectPath(projectFolder, repository) === null) {
            throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
        }

        changed(call, what);
    };

    return {
        status: async () => ({ ...HOLDS.status, repo: HOLDS.status.repository }) as unknown as GitStatus,
        diff: async () => HOLDS.diff as unknown as GitDiffResult,
        log: async () => ({ commits: HOLDS.log.map(inSeconds), cursor: null }) as unknown as GitLogResult,
        refs: async () =>
            ({
                refs: HOLDS.refs.map(({ default: isDefault, inWorktree, ...ref }) => ({
                    ...inSeconds(ref),
                    isDefault,
                    ...(inWorktree ? { worktree: '/work/worktrees/topic' } : {})
                }))
            }) as unknown as GitRefsResult,
        blob: async () => HOLDS.blob as unknown as GitBlobResult,
        compare: async () =>
            ({
                fromCommit: compared.from,
                toCommit: compared.to,
                baseCommit: compared.base,
                diff: { files, truncated: compared.truncated },
                left: side(onlyInFrom),
                right: side(onlyInTo)
            }) as unknown as GitCompareResult,
        stage: async (_folder, repository, paths) => write(repository, 'git.stage', paths),
        unstage: async (_folder, repository, paths) => write(repository, 'git.unstage', paths),
        async commit(_folder, repository, message) {
            write(repository, 'git.commit', message);

            return HOLDS.commit;
        },
        fetch: async (_folder, repository) => write(repository, 'git.fetch', undefined),
        async createBranch(_folder, repository, name) {
            write(repository, 'git.createBranch', name);

            return HOLDS.branch.commit;
        },
        async createWorktree(_place, repository, branch) {
            const { created, ...worktree } = HOLDS.worktree;

            write(repository, 'worktrees.create', branch);

            return { worktree: worktree as unknown as Worktree, created };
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
        files: [
            ...HOLDS.turnDiff.files.map(({ change: _change, ...file }) => ({ ...file, kind: 'update' as const })),
            // Ruimte's own folder, which an extension never reads.
            { path: '.ruimte/project.json', kind: 'update' as const, added: 1, deleted: 0, diff: '+{}\n' }
        ]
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
        start: async (nodeId, cwd) => {
            const profile = records.get(nodeId)?.profile;
            const described =
                profile === undefined
                    ? null
                    : await host.profileSpawn(profile.extension, profile.id, { project: { id: projectId, name: 'Shop', folder: projectFolder }, cwd });

            await daemon.sessions.create({
                sessionId: nodeId,
                cwd,
                cols: 80,
                rows: 24,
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
    const startChat = extensionChatStarter({
        host: daemon.host,
        actions: serverActions,
        folderOf: (id) => projects.index.folderOf(id),
        projectOfFolder: (place) => projects.index.projectOfFolder(place),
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
            state: async (chatId) => ({ working: startedChats.has(chatId), startedBy: startedChats.get(chatId) ?? null, forkOf: 'chat-0' })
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

                await daemon.sessions.kill(nodeId);

                return true;
            }
        }),
        problems: () => problems,
        databases: () => ({ connections: async () => HOLDS.connections, query: async () => HOLDS.rows }),
        processes: () => heldProcesses(projectId),
        usage: () => heldUsage(projectId),
        drawings: () => daemon.host.drawings as DrawingStore,
        diagrams: () => daemon.host.diagrams as DiagramStore
    };
    const host: ExtensionHost = new ExtensionHost({
        store,
        projectOf: async () => project,
        openProjects: async () => (opened ? [project] : []),
        machine,
        linuxRuntime: async (wanted) => {
            const arch = linuxArchOf(wanted) ?? 'arm64';

            return {
                version: '1.0.0',
                folder: `/runtimes/linux-${arch}`,
                step: { title: 'Get Ruimte for Linux', spawn: { command: 'ruimte', args: ['linux-runtime', arch] } }
            };
        },
        launchesChanged: (_id, source) => void launchChanges.set(source, (launchChanges.get(source) ?? 0) + 1),
        agentsDescribed: () => agentDescribed.resolve()
    });
    const emitted: { name: string; payload?: unknown }[] = [];
    const notified: { title: string; body: string; opens: string }[] = [];

    // As a client hears it: the event crosses as JSON and is read by its schema.
    host.subscribe(`contract-${worlds}`, ({ event, payload }) => {
        if (event === 'extension.message') {
            const { name, payload: said } = ExtensionMessageEventSchema.parse(JSON.parse(JSON.stringify(payload)));

            emitted.push(said === undefined ? { name } : { name, payload: said });
        } else if (event === 'extension.notification') {
            const { title, titles, body, viewId, nodeId } = ExtensionNotificationEventSchema.parse(JSON.parse(JSON.stringify(payload)));

            notified.push({ title: titleOf({ title, titles }), body, opens: nodeId ?? viewId });
        }
    });
    hosts.push(host);

    if (linked) {
        await host.linked((await buildExtension(folder)).outdir);
    } else {
        await host.install(readFileSync((await packExtension(folder)).path).toString('base64'));
    }

    await daemon.sessions.create({ sessionId: personTerminal, cols: 80, rows: 24, cwd: projectFolder });

    const call = async (method: string, ...args: unknown[]) => {
        try {
            return { ok: true as const, value: await host.call(ID, method, args) };
        } catch (e) {
            const { code, message } = extensionFailureOf(e);

            return { ok: false as const, error: { code: code === 'invalid-input' ? 'failed' : code, message } };
        }
    };

    return {
        project: projectId,
        call,
        fire: (name, payload) => host.forwardEvent(name as 'chat.event', { project: { id: projectId }, ...payload } as never),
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
        launches: async (source) => {
            const listed = (await host.launchSources(project)).find((listing) => listing.source === source);

            if (listed === undefined) {
                throw new Error(`${ID} lists no launch source ${source}`);
            }

            await host.watchLaunchSource(ID, source, project, true);

            return { title: titleOf(listed), launches: listed.launches };
        },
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
        logs: async () =>
            readFileSync(store.logFile(ID), 'utf8')
                .split('\n')
                .filter((line) => line !== '')
    };
};

serverContract(openWorld);
projectContract(serverProjectWorld(openWorld));
