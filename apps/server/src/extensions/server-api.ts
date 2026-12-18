/*
 * The `@ruimte/extension/server` an extension's `server/` imports, with everything around it handed in: how it asks the
 * daemon, its clock, where it says things and where it keeps its values. The process an extension runs in hands in
 * pipes and files (`server-runtime.ts`); `createTestServer` hands in memory and a clock a test turns.
 */
import {
    EXTENSION_FILE_MAX_BYTES,
    extensionActionOutputOf,
    fileExtensionsProblem,
    missingPermissionMessage,
    unwrapExtensionResult
} from '@ruimte/contracts/extension-client';
import { extensionAgentKind, extensionPointOf, extensionPointRefusal, projectSettingKey } from '@ruimte/contracts/extension-providers';
import type * as PublicServer from '../../../../packages/extension/server';
import { askRefusal, everyMs, SCHEDULE_NEEDS_CLOCK } from './policy.ts';

type Result<Value> = PublicServer.Result<Value>;

/* Where `storage` and `secrets` keep their values. A failure to read or write answers as a Result, never a throw. */
export interface KeyValues {
    get(key: string): Promise<Result<unknown>>;
    set(key: string, value: unknown): Promise<Result<void>>;
    delete(key: string): Promise<Result<void>>;
}

interface ServerClock {
    /* `run` settles once the task has, and never rejects, so a test's clock can wait for it. */
    every(ms: number, run: () => Promise<void>): void;
}

export type ServerMessage =
    | { type: 'tool'; name: string; description: string; parameters: unknown }
    | { type: 'subscribe'; name: string }
    // A terminal profile it defined; `available` says whether it has a say in where the profile shows.
    | { type: 'profile'; id: string; title: string; icon?: string; available: boolean }
    // A launch source it defined; `watches` says whether it tells when its list changed.
    | { type: 'launchSource'; id: string; title: string; watches: boolean }
    // What a launch source said through the `changed` of its `watch`.
    | { type: 'launchesChanged'; source: string; projectId: string }
    | { type: 'problemSource'; id: string; title: string }
    | { type: 'machineSource'; id: string; title: string }
    // A line a machine source reported while it described a start, by the number the machine asked under.
    | { type: 'machineReport'; run: number; line: string }
    | { type: 'notificationChannel'; id: string; title: string }
    | { type: 'uiSource'; id: string; description: string; parameters?: object }
    | { type: 'reference'; id: string; title: string }
    | { type: 'slashCommand'; name: string; description: string }
    // An agent it describes for the machine to start: its name, how it speaks, its program and the models it names.
    | { type: 'agentProvider'; id: string; description: unknown }
    | { type: 'emit'; name: string; payload: unknown };

interface ServerApiOptions {
    dataFolder: string;
    platform: string;
    permissions: ReadonlySet<string>;
    /* What its manifest lists under `provides` and `proposed`, and whether a proposed part works for where it came from. */
    provides: { id: string; provides?: Readonly<Record<string, readonly string[]>> | undefined; proposed?: readonly string[] | undefined };
    proposedAllowed: boolean;
    /*
     * The daemon holds what this process does not: the person's agents and chats. It checks the permission too, and
     * its refusal answers as a Result. Only an argument of the wrong shape throws, as the extension's own mistake. Once
     * `signal` aborts, the ask answers `cancelled` and the daemon is told to let go of it.
     */
    ask(method: string, args: unknown[], signal?: AbortSignal): Promise<Result<unknown>>;
    clock: ServerClock;
    send(message: ServerMessage): void;
    storage: KeyValues;
    secrets: KeyValues;
    log: { info(message: string): void; error(message: string, error?: unknown): void };
}

/* Thrown for a method or tool the extension does not have, which the client reads as `not-found`. */
export class MissingHandler extends Error {}

export interface ServerCore {
    server: typeof PublicServer;
    /* Settles once every agent provider the module defined said what it is, which one that lists its models does a moment later. */
    agentsDescribed(): Promise<void>;
    runTool(name: string, input: unknown, context: { caller: string }): unknown;
    readNodeContext(nodeType: string, data: unknown): unknown;
    /* Asks a terminal profile where it shows, or what it starts. */
    askProfile(id: string, method: 'available' | 'spawn', input: unknown): unknown;
    /* Asks a launch source what it lists in a project, or to start or stop telling when that changes. */
    askLaunchSource(id: string, method: LaunchSourceMethod, project: PublicServer.ProjectInfo): unknown;
    deliver(name: string, payload: unknown): void;
    /* Asks a machine source what it lists in a project, or what starts a machine in one of those places. */
    askMachineSource(id: string, method: 'list' | 'start', input: MachineSourceAsk): unknown;
    /* The person stopped the start a machine source describes under this number. */
    abortMachineStart(run: number): void;
    /* Hands a notification channel what to tell a person, and settles once the channel did. */
    deliverNotification(id: string, notification: PublicServer.Notification): unknown;
    /* Asks a UI source what a block shows, with the arguments the block wrote. */
    readUiSource(id: string, args: Record<string, PublicServer.Json>, project: PublicServer.ProjectInfo): unknown;
    /* Asks a reference what it lists for `#`, or the text of one thing it listed. */
    askReference(id: string, method: 'list' | 'read', input: ReferenceAsk): unknown;
    /* Asks a slash command what it puts in the prompt. */
    expandCommand(name: string, args: string, project: PublicServer.ProjectInfo): unknown;
    /* A file or folder `files.watch` follows changed, by the number the watch asked under; null paths when the machine could not name them. */
    fileChanged(watch: number, paths: string[] | null): void;
    /* Runs every `onDispose` listener and settles once all did, a throw of one logged. */
    dispose(): Promise<void>;
}

export type LaunchSourceMethod = 'list' | 'watch' | 'unwatch';

export interface MachineSourceAsk {
    project: PublicServer.ProjectInfo;
    // Only a start names these: the place as the machine read it from `list`, and the number its reports go under.
    candidate?: PublicServer.MachineCandidate;
    run?: number;
}

export interface ReferenceAsk {
    project: PublicServer.ProjectInfo;
    // Only a read names the thing, as `list` answered it.
    item?: PublicServer.ReferenceItem;
}

type Listener = (payload: unknown) => void;
type TerminalProfile = Parameters<typeof PublicServer.defineTerminalProfile>[0];
type LaunchSource = Parameters<typeof PublicServer.defineLaunchSource>[0];
type MachineSource = Parameters<typeof PublicServer.defineMachineSource>[0];
type NotificationChannel = Parameters<typeof PublicServer.defineNotificationChannel>[0];
type UiSource = Parameters<typeof PublicServer.defineUiSource>[0];
type Reference = Parameters<typeof PublicServer.defineReference>[0];
type SlashCommand = Parameters<typeof PublicServer.defineSlashCommand>[0];
type AgentProvider = Parameters<typeof PublicServer.defineAgentProvider>[0];

interface Ref {
    id: string;
}

function mapResult<Value, Next>(result: Result<Value>, next: (value: Value) => Next): Result<Next> {
    return result.ok ? { ok: true, value: next(result.value) } : result;
}

/* The values of `storage.json` or `secrets.json`, or null for a file that is no JSON object and must not be written over. */
export function parseKeyValues(text: string): Record<string, unknown> | null {
    try {
        const values: unknown = JSON.parse(text);

        return typeof values === 'object' && values !== null && !Array.isArray(values) ? (values as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

/* What an ask answers once its `signal` stopped it, on the process of `server/` and the test server alike. */
export function cancelledAsk(): Result<never> {
    return { ok: false, error: { code: 'cancelled', message: 'The call was stopped' } };
}

/* Only a key that was written: `constructor` or `__proto__` would otherwise answer with what every object has. */
export function ownValue(values: Readonly<Record<string, unknown>>, key: string): unknown {
    return Object.hasOwn(values, key) ? values[key] : undefined;
}

export function callHandler(handlers: Readonly<Record<string, unknown>>, method: string, args: unknown[]): unknown {
    const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;

    if (typeof handler !== 'function') {
        throw new MissingHandler(`No method ${method}`);
    }

    return (handler as (...values: unknown[]) => unknown)(...args);
}

export function createServerApi(options: ServerApiOptions): ServerCore {
    const { ask, send, permissions, provides } = options;
    const listeners = new Map<string, Set<Listener>>();
    const tools = new Map<string, { run(input: unknown, context: { caller: string }): unknown }>();
    const nodeContexts = new Map<string, (node: { data: unknown }) => unknown>();
    const profiles = new Map<string, TerminalProfile>();
    const launchSources = new Map<string, LaunchSource>();
    // What stops a launch source's watch of a project, by source and project.
    const launchWatches = new Map<string, () => void>();
    const machineSources = new Map<string, MachineSource>();
    // What aborts the signal of a start a machine source describes, by the number the machine asked under.
    const machineStarts = new Map<number, AbortController>();
    const notificationChannels = new Map<string, NotificationChannel>();
    const uiSources = new Map<string, UiSource>();
    const references = new Map<string, Reference>();
    const slashCommands = new Map<string, SlashCommand>();
    // Settles once every agent provider that lists its models said what it is.
    let agentsDescribed: Promise<void> = Promise.resolve();
    const fileWatches = new Map<number, (change: PublicServer.FileChange) => void>();
    let nextFileWatch = 1;
    const disposers: (() => unknown)[] = [];
    const typed = <Value>(method: string, args: unknown[], signal?: AbortSignal) => ask(method, args, signal) as Promise<Result<Value>>;
    const writeFile = async (
        method: 'files.write' | 'files.writeBytes',
        project: Ref,
        path: string,
        content: { kind: 'text'; text: string } | { kind: 'bytes'; data: string },
        options: PublicServer.WriteOptions | undefined
    ): Promise<Result<string>> => {
        const version = options?.version === undefined ? {} : { version: options.version };

        return mapResult(await typed<{ version: string }>(method, [{ projectId: project.id, path, content, ...version }]), (written) => written.version);
    };

    /* A provider registers at the top of the module, where a Result has nobody to read it, so one it may not register throws. */
    const mayDefine = (define: string, id: string): void => {
        const permission = extensionPointOf('server', define)?.point.permission;

        if (permission !== undefined && !permissions.has(permission)) {
            throw new Error(missingPermissionMessage(options.provides.id, permission));
        }

        const refused = extensionPointRefusal(options.provides, 'server', define, id, options.proposedAllowed);

        if (refused !== null) {
            throw new Error(refused);
        }
    };

    const server = {
        machine: {
            platform: options.platform,
            dataFolder: options.dataFolder,
            run: async <Name extends PublicServer.MachineActionName>(project: Ref, action: Name, input: PublicServer.MachineInput<Name>) =>
                mapResult(
                    await typed<unknown>('action', [project.id, action, input ?? {}]),
                    (output) => extensionActionOutputOf(action, output) as PublicServer.MachineOutput<Name>
                ),
            linuxRuntime: (wanted: { arch?: PublicServer.LinuxArch } = {}) => typed<PublicServer.LinuxRuntime>('machine.linuxRuntime', [wanted])
        },
        languageServers: {
            add: async (languageServer: PublicServer.LanguageServer) => mapResult(await ask('languages.add', [languageServer]), () => undefined)
        },
        agents: {
            run: ({ signal, ...runOptions }: { prompt: string; context?: string[]; provider?: string; signal?: AbortSignal }) =>
                typed<{ text: string }>('agents.run', [runOptions], signal),
            async start({
                project,
                folder,
                view,
                near,
                prompt,
                provider,
                title,
                mode,
                hidden
            }: {
                project?: Ref;
                folder?: string;
                view?: Ref;
                near?: Ref[];
                prompt?: string;
                provider?: string;
                title?: string;
                mode?: PublicServer.AgentMode;
                hidden?: boolean;
            }) {
                if ((project === undefined) === (folder === undefined)) {
                    throw new TypeError('agents.start needs a project or a folder, not both');
                }

                const beside = near?.[0]?.id;
                // A chat in another project's folder has no canvas of this one to stand on, and one the extension draws stands on none.
                const placed = folder === undefined && hidden !== true;
                const started = await typed<{ nodeId: string }>('agents.start', [
                    {
                        projectId: project?.id ?? '',
                        ...(folder === undefined ? {} : { folder }),
                        ...(view === undefined || !placed ? {} : { viewId: view.id }),
                        ...(beside === undefined || !placed ? {} : { beside }),
                        ...(prompt === undefined ? {} : { prompt }),
                        ...(provider === undefined ? {} : { provider }),
                        ...(title === undefined ? {} : { title }),
                        ...(mode === undefined ? {} : { mode }),
                        ...(hidden === true ? { hidden: true } : {})
                    }
                ]);

                return mapResult(started, ({ nodeId }) => ({ id: nodeId }));
            }
        },
        chats: {
            list: () => typed<PublicServer.ChatSummary[]>('chats.list', []),
            read: (chat: Ref, readOptions: { since?: number } = {}) =>
                typed<PublicServer.ChatThread>('chats.read', readOptions.since === undefined ? [chat.id] : [chat.id, readOptions.since]),
            send: async (chat: Ref, text: string) => mapResult(await ask('chats.send', [chat.id, text]), () => undefined)
        },
        defineTerminalProfile(profile: TerminalProfile): void {
            mayDefine('defineTerminalProfile', profile.id);
            profiles.set(profile.id, profile);
            send({
                type: 'profile',
                id: profile.id,
                title: profile.title,
                ...(profile.icon === undefined ? {} : { icon: profile.icon }),
                available: profile.available !== undefined
            });
        },
        defineLaunchSource(source: LaunchSource): void {
            mayDefine('defineLaunchSource', source.id);
            launchSources.set(source.id, source);
            send({ type: 'launchSource', id: source.id, title: source.title, watches: source.watch !== undefined });
        },
        defineProblemSource(source: { id: string; title: string }): void {
            mayDefine('defineProblemSource', source.id);
            send({ type: 'problemSource', id: source.id, title: source.title });
        },
        defineMachineSource(source: MachineSource): void {
            mayDefine('defineMachineSource', source.id);
            machineSources.set(source.id, source);
            send({ type: 'machineSource', id: source.id, title: source.title });
        },
        defineNotificationChannel(channel: NotificationChannel): void {
            mayDefine('defineNotificationChannel', channel.id);
            notificationChannels.set(channel.id, channel);
            send({ type: 'notificationChannel', id: channel.id, title: channel.title });
        },
        defineUiSource(source: UiSource): void {
            mayDefine('defineUiSource', source.id);
            uiSources.set(source.id, source);
            send({
                type: 'uiSource',
                id: source.id,
                description: source.description,
                ...(source.parameters === undefined ? {} : { parameters: source.parameters })
            });
        },
        defineReference(reference: Reference): void {
            mayDefine('defineReference', reference.id);
            references.set(reference.id, reference);
            send({ type: 'reference', id: reference.id, title: reference.title });
        },
        defineSlashCommand(command: SlashCommand): void {
            mayDefine('defineSlashCommand', command.name);
            slashCommands.set(command.name, command);
            send({ type: 'slashCommand', name: command.name, description: command.description });
        },
        defineAgentProvider(provider: AgentProvider): void {
            mayDefine('defineAgentProvider', provider.id);

            if (extensionAgentKind(options.provides.id, provider.id) === null) {
                throw new Error(`defineAgentProvider ${provider.id}: the id of the extension and this id are together at most 29 characters`);
            }

            // Described here, once: the machine starts the program for each chat without asking this process again.
            const spawn = provider.spawn();
            const describe = (models: { id: string; name: string }[]): void =>
                send({ type: 'agentProvider', id: provider.id, description: { name: provider.name, protocol: provider.protocol, spawn, models } });

            if (provider.models === undefined) {
                describe([]);

                return;
            }

            const listed = (async () => provider.models?.() ?? [])().then(describe, (e: unknown) => {
                options.log.error(`The models of ${provider.id} could not be listed:`, e);
                describe([]);
            });

            agentsDescribed = Promise.all([agentsDescribed, listed]).then(() => undefined);
        },
        problems: {
            report: async (project: Ref, source: string, reported: PublicServer.FileProblems[]) =>
                mapResult(await ask('problems.report', [project.id, source, reported]), () => undefined),
            clear: async (project: Ref, source: string) => mapResult(await ask('problems.clear', [project.id, source]), () => undefined)
        },
        files: {
            readText: (async (project: Ref, path: string, options?: { version?: boolean }) =>
                mapResult(await typed<{ text: string; version: string }>('files.readText', [project.id, path]), ({ text, version }) =>
                    options?.version === true ? { text, version } : text
                )) as typeof PublicServer.files.readText,
            readBytes: (async (project: Ref, path: string, options?: { version?: boolean }) =>
                mapResult(await typed<{ data: string; version: string }>('files.readBytes', [project.id, path]), ({ data, version }) => {
                    const bytes = new Uint8Array(Buffer.from(data, 'base64'));

                    return options?.version === true ? { bytes, version } : bytes;
                })) as typeof PublicServer.files.readBytes,
            write: (project: Ref, path: string, text: string, options?: PublicServer.WriteOptions) =>
                writeFile('files.write', project, path, { kind: 'text', text }, options),
            writeBytes: (project: Ref, path: string, bytes: Uint8Array, options?: PublicServer.WriteOptions) => {
                if (!(bytes instanceof Uint8Array)) {
                    throw new TypeError('files.writeBytes takes a Uint8Array');
                }

                // Encoded, it would pass the wire's own bound and fail as a wrong argument, where the client answers `limit`.
                if (bytes.byteLength > EXTENSION_FILE_MAX_BYTES) {
                    const refused = askRefusal(provides.id, 'files.writeBytes', [], permissions) ?? {
                        code: 'limit' as const,
                        message: `One write carries at most ${EXTENSION_FILE_MAX_BYTES} bytes`
                    };

                    return Promise.resolve({ ok: false, error: refused });
                }

                const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');

                return writeFile('files.writeBytes', project, path, { kind: 'bytes', data }, options);
            },
            list: (project: Ref, folder: string) => typed<PublicServer.FileEntry[]>('files.list', [project.id, folder]),
            find: async (project: Ref, { folder, globs, extensions, limit }: PublicServer.FindFiles = {}) => {
                const problem = extensions === undefined ? null : fileExtensionsProblem('files.find', extensions);

                if (problem !== null) {
                    throw new TypeError(problem);
                }

                // Named one by one, so no key of the options stands in for the project.
                return typed<PublicServer.FoundFiles>('files.find', [
                    {
                        ...(folder === undefined ? {} : { folder }),
                        ...(globs === undefined ? {} : { globs }),
                        ...(extensions === undefined ? {} : { extensions }),
                        ...(limit === undefined ? {} : { limit }),
                        projectId: project.id
                    }
                ]);
            },
            async watch(project: Ref, path: string, listener: (change: PublicServer.FileChange) => void) {
                const watch = nextFileWatch;

                nextFileWatch += 1;
                // Before the ask, so a change the machine reports with its answer is heard.
                fileWatches.set(watch, listener);

                const watching = await ask('files.watch', [project.id, path, watch]);

                if (!watching.ok) {
                    fileWatches.delete(watch);

                    return watching;
                }

                const stop = (): void => {
                    if (fileWatches.delete(watch)) {
                        void ask('files.unwatch', [watch]);
                    }
                };

                return { ok: true as const, value: stop };
            }
        },
        terminals: {
            read: (terminal: Ref) => typed<string>('terminals.read', [terminal.id]),
            async open({ project, profile, title, cwd, near }: PublicServer.OpenTerminal) {
                const beside = near?.[0]?.id;
                const opened = await typed<{ nodeId: string }>('terminals.open', [
                    {
                        projectId: project.id,
                        ...(profile === undefined ? {} : { profile }),
                        ...(title === undefined ? {} : { title }),
                        ...(cwd === undefined ? {} : { cwd }),
                        ...(beside === undefined ? {} : { beside })
                    }
                ]);

                return mapResult(opened, ({ nodeId }) => ({ id: nodeId }));
            },
            write: async (terminal: Ref, text: string) => mapResult(await ask('terminals.write', [terminal.id, text]), () => undefined)
        },
        defineAgentTool(tool: { id: string; description: string; parameters?: unknown; run(input: never, context: { caller: string }): unknown }): void {
            tools.set(tool.id, tool as { run(input: unknown, context: { caller: string }): unknown });
            send({ type: 'tool', name: tool.id, description: tool.description, parameters: tool.parameters ?? { type: 'object', properties: {} } });
        },
        schedule(task: { id: string; every: string; run(): unknown }): void {
            if (!permissions.has('clock')) {
                throw new Error(SCHEDULE_NEEDS_CLOCK);
            }

            options.clock.every(everyMs(task.every), () =>
                (async () => {
                    await task.run();
                })().catch((e: unknown) => options.log.error(`${task.id} failed:`, e))
            );
        },
        defineServer: <Api extends Record<string, (...args: never[]) => Promise<unknown>>>(api: Api): Api => api,
        onEvent<Name extends keyof PublicServer.ServerEvents>(
            name: Name,
            listener: (event: PublicServer.ServerEvents[Name]) => void,
            filter?: { project?: Ref }
        ): () => void {
            const group = listeners.get(name) ?? new Set();
            const only = filter?.project?.id;
            // The daemon hands on only the payload `ServerEvents` names for this event.
            const heard: Listener =
                only === undefined
                    ? (listener as Listener)
                    : (payload) => {
                          if ((payload as { project?: Ref }).project?.id === only) {
                              (listener as Listener)(payload);
                          }
                      };

            group.add(heard);
            listeners.set(name, group);
            send({ type: 'subscribe', name });

            return () => {
                group.delete(heard);
            };
        },
        emit<Events extends object>(...[name, payload]: PublicServer.ServerEventArgs<Events>): void {
            send({ type: 'emit', name, payload });
        },
        // Only types tell it apart from `emit`, so it says the same.
        serverEvents: <Events extends object>(): PublicServer.ServerEventEmitter<Events> => ({
            emit: (...[name, payload]: PublicServer.ServerEventArgs<Events>) => send({ type: 'emit', name, payload })
        }),
        onDispose(listener: () => unknown): void {
            disposers.push(listener);
        },
        canvas: {
            nodes: <Data>(project: Ref, nodesOptions: { type?: string } = {}) =>
                typed<PublicServer.ExtensionNode<Data>[]>('canvas.nodes', nodesOptions.type === undefined ? [project.id] : [project.id, nodesOptions.type]),
            update: async <Data>(project: Ref, node: Ref, patch: { title?: string; data?: Data; dataVersion?: number }) =>
                mapResult(await ask('canvas.update', [project.id, node.id, patch]), () => undefined)
        },
        defineNodeContext<Data>(nodeType: string, read: (node: { data: Data }) => Promise<{ text: string }[]> | { text: string }[]): void {
            nodeContexts.set(nodeType, read as (node: { data: unknown }) => unknown);
        },
        storage: {
            machine: {
                // What was set under the key, which only the extension knows the shape of.
                get: async <Value>(key: string) => (await options.storage.get(key)) as Result<Value | undefined>,
                set: <Value>(key: string, value: Value) => options.storage.set(key, value),
                delete: (key: string) => options.storage.delete(key)
            }
        },
        projectSettings: {
            // The client's section writes the key into what this extension stores, so the read needs no ask of its own.
            async get<Value extends boolean | string>(project: Ref, key: string) {
                return (await options.storage.get(projectSettingKey(project.id, key))) as Result<Value | undefined>;
            }
        },
        secrets: {
            get: async (key: string) => (await options.secrets.get(key)) as Result<string | undefined>,
            set: (key: string, value: string) => options.secrets.set(key, value),
            delete: (key: string) => options.secrets.delete(key)
        },
        unwrap: unwrapExtensionResult,
        log: options.log
        // Held to the public types, so a change to one side breaks the check rather than an extension.
    } satisfies typeof PublicServer;

    return {
        server,
        agentsDescribed: () => agentsDescribed,
        runTool(name, input, context) {
            const tool = tools.get(name);

            if (tool === undefined) {
                throw new MissingHandler(`No tool ${name}`);
            }

            return tool.run(input, context);
        },
        readNodeContext: (nodeType, data) => nodeContexts.get(nodeType)?.({ data }) ?? [],
        askProfile(id, method, input) {
            const profile = profiles.get(id);

            if (profile === undefined) {
                throw new MissingHandler(`No terminal profile ${id}`);
            }

            if (method === 'available') {
                return profile.available?.(input as PublicServer.ProjectInfo) ?? true;
            }

            return profile.spawn(input as { project: PublicServer.ProjectInfo; cwd: string });
        },
        async askLaunchSource(id, method, project) {
            const source = launchSources.get(id);

            if (source === undefined) {
                throw new MissingHandler(`No launch source ${id}`);
            }

            if (method === 'list') {
                return source.list(project);
            }

            const key = `${id}\n${project.id}`;
            const stop = launchWatches.get(key);

            // A watch asked for twice is one watch, and one that was never there stops nothing.
            launchWatches.delete(key);
            stop?.();

            if (method === 'watch' && source.watch !== undefined) {
                launchWatches.set(key, await source.watch(project, () => send({ type: 'launchesChanged', source: id, projectId: project.id })));
            }

            return null;
        },
        async askMachineSource(id, method, { project, candidate, run }) {
            const source = machineSources.get(id);

            if (source === undefined) {
                throw new MissingHandler(`No machine source ${id}`);
            }

            if (method === 'list') {
                return source.list(project);
            }

            if (candidate === undefined || run === undefined) {
                throw new TypeError('A start names a place and a number');
            }

            const abort = new AbortController();

            machineStarts.set(run, abort);

            try {
                return await source.start(candidate, {
                    project,
                    report: (line) => send({ type: 'machineReport', run, line: String(line) }),
                    signal: abort.signal
                });
            } finally {
                machineStarts.delete(run);
            }
        },
        abortMachineStart(run) {
            machineStarts.get(run)?.abort();
        },
        async deliverNotification(id, notification) {
            const channel = notificationChannels.get(id);

            if (channel === undefined) {
                throw new MissingHandler(`No notification channel ${id}`);
            }

            await channel.deliver(notification);

            return null;
        },
        readUiSource(id, args, project) {
            const source = uiSources.get(id);

            if (source === undefined) {
                throw new MissingHandler(`No UI source ${id}`);
            }

            return source.read(args, { project });
        },
        askReference(id, method, { project, item }) {
            const reference = references.get(id);

            if (reference === undefined) {
                throw new MissingHandler(`No reference ${id}`);
            }

            if (method === 'list') {
                return reference.list({ project });
            }

            if (item === undefined) {
                throw new TypeError('A read names the thing to read');
            }

            return reference.read(item, { project });
        },
        expandCommand(name, args, project) {
            const command = slashCommands.get(name);

            if (command === undefined) {
                throw new MissingHandler(`No slash command ${name}`);
            }

            return command.run(args, { project });
        },
        deliver(name, payload) {
            for (const listener of listeners.get(name) ?? []) {
                listener(payload);
            }
        },
        fileChanged(watch, paths) {
            fileWatches.get(watch)?.({ paths });
        },
        async dispose() {
            await Promise.all(
                disposers.map(async (dispose) => {
                    try {
                        await dispose();
                    } catch (e) {
                        options.log.error('onDispose failed:', e);
                    }
                })
            );
        }
    };
}
