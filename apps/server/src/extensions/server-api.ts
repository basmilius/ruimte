/*
 * The `@ruimte/extension/server` an extension's `server/` imports, with everything around it handed in: how it asks the
 * daemon, its clock, where it says things and where it keeps its values. The process an extension runs in hands in
 * pipes and files (`server-runtime.ts`); `createTestServer` hands in memory and a clock a test turns.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { ExtensionError, missingPermissionMessage, runListener, unwrapExtensionResult } from '@ruimte/contracts/extension-client';
import { withKnownOptions } from '@ruimte/contracts/extension-options';
import { extensionAgentKind, extensionPointOf, extensionPointRefusal } from '@ruimte/contracts/extension-providers';
import { isExtensionErrorCode } from '@ruimte/contracts/extension-results';
import { assertStorageKey, extensionKeysIn, machineSettingKey } from '@ruimte/contracts/extension-storage';
import type * as PublicServer from '../../../../packages/extension/server';
import { everyMs, SCHEDULE_NEEDS_CLOCK, TOOL_NEEDS_PERMISSION } from './policy.ts';
import { createInProject } from './server-project.ts';

type Result<Value> = PublicServer.Result<Value>;

/* Where `storage` and `secrets` keep their values. A failure to read or write answers as a Result, never a throw. */
export interface KeyValues {
    get(key: string): Promise<Result<unknown>>;
    set(key: string, value: unknown): Promise<Result<void>>;
    delete(key: string): Promise<Result<void>>;
}

/* Every key of the extension on this machine as the file has it, the settings of a person and of a project among them. */
export interface StoredValues extends KeyValues {
    keys(): Promise<Result<string[]>>;
}

interface ServerClock {
    /* `run` settles once the task has, and never rejects, so a test's clock can wait for it. */
    every(ms: number, run: () => Promise<void>): void;
}

export type ServerMessage =
    | { type: 'tool'; name: string; description: string; parameters: unknown }
    | { type: 'subscribe'; name: string }
    /* The last listener of the event stopped, so the machine may stop watching for it. */
    | { type: 'unsubscribe'; name: string }
    // A terminal profile it defined; `available` says whether it has a say in where the profile shows.
    | { type: 'profile'; id: string; title: PublicServer.Text; icon?: string; available: boolean }
    // A launch source it defined; `watches` says whether it tells when its list changed.
    | { type: 'launchSource'; id: string; title: PublicServer.Text; watches: boolean }
    // What a launch source said through the `changed` of its `watch`.
    | { type: 'launchesChanged'; source: string; projectId: string }
    | { type: 'problemSource'; id: string; title: string }
    | { type: 'machineSource'; id: string; title: PublicServer.Text }
    // A line a machine source reported while it described a start, by the number the machine asked under.
    | { type: 'machineReport'; run: number; line: string }
    | { type: 'notificationChannel'; id: string; title: PublicServer.Text }
    | { type: 'uiSource'; id: string; description: string; parameters?: object }
    | { type: 'reference'; id: string; title: PublicServer.Text }
    | { type: 'slashCommand'; name: string; description: PublicServer.Text }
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
    storage: StoredValues;
    secrets: KeyValues;
    log: { info(message: string): void; error(message: string, error?: unknown): void };
}

/* Thrown for a method or tool the extension does not have, which the client reads as `not-found`. */
export class MissingHandler extends Error {}

export interface ServerCore {
    server: typeof PublicServer;
    /* Settles once every agent provider the module defined said what it is, which one that lists its models does a moment later. */
    agentsDescribed(): Promise<void>;
    runTool(name: string, input: unknown, context: PublicServer.AgentToolContext): unknown;
    readNodeContext(node: PublicServer.ExtensionNode, project: PublicServer.ProjectInfo): unknown;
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
    /* What a CLI wrote in a run of `agents.stream`, by the number it was asked under; one that ended hears nothing more. */
    agentPiece(run: number, text: string): void;
    /* A key this extension keeps on the machine changed, whoever changed it, by its name in the file. */
    storageChanged(key: string): void;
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
type NodeContextReader = (node: PublicServer.ExtensionNode, context: { project: PublicServer.ProjectInfo }) => unknown;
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

/* Not `asError` of ADE CORE: the bundled runtimes name each module by its versioned path, so every bump would make them stale. */
export function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

/* Only a key that was written: `constructor` or `__proto__` would otherwise answer with what every object has. */
export function ownValue(values: Readonly<Record<string, unknown>>, key: string): unknown {
    return Object.hasOwn(values, key) ? values[key] : undefined;
}

// Of one call at a time, however many run at once, which a variable could not tell apart after an await.
const callers = new AsyncLocalStorage<PublicServer.ProjectInfo | null>();

/* Runs a method of `defineServer`, for which `callerProject` answers `caller`. */
export function callHandler(handlers: Readonly<Record<string, unknown>>, method: string, args: unknown[], caller: PublicServer.ProjectInfo | null): unknown {
    const handler = Object.hasOwn(handlers, method) ? handlers[method] : undefined;

    if (typeof handler !== 'function') {
        throw new MissingHandler(`No method ${method}`);
    }

    return callers.run(caller, () => (handler as (...values: unknown[]) => unknown)(...args));
}

/* What code of an extension threw, as whoever asked reads it. Only an `ExtensionError` says a code and words of its own. */
export function thrownFailure(e: unknown): { code: PublicServer.ExtensionErrorCode; text: PublicServer.Text } {
    if (e instanceof MissingHandler) {
        return { code: 'not-found', text: e.message };
    }

    if (e instanceof ExtensionError) {
        return { code: isExtensionErrorCode(e.code) ? e.code : 'failed', text: e.text };
    }

    return { code: 'failed', text: e instanceof Error ? e.message : String(e) };
}

export function createServerApi(options: ServerApiOptions): ServerCore {
    const { ask, send, permissions, provides } = options;
    const listeners = new Map<string, Set<Listener>>();
    // What the machine told of each project open now, by its id. It tells the closing too to whoever follows the opening.
    const openProjects = new Map<string, object>();
    const tools = new Map<string, { run(input: unknown, context: PublicServer.AgentToolContext): unknown }>();
    const nodeContexts = new Map<string, NodeContextReader>();
    // What follows each key, by its name in the file.
    const watchers = new Map<string, Set<() => void>>();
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
    const disposers: (() => unknown)[] = [];
    const typed = <Value>(method: string, args: unknown[], signal?: AbortSignal) => ask(method, args, signal) as Promise<Result<Value>>;
    // A throw nobody catches would end the process of `server/`, with every other listener in it.
    const tell = (what: string, listener: () => unknown): void => runListener(listener, (e) => options.log.error(`A listener of ${what} failed:`, e));
    const watchKey = (what: string, key: string, listener: () => void): (() => void) => {
        const group = watchers.get(key) ?? new Set();
        // Of its own, so one listener that follows a key twice stops only the watch it stops.
        const heard = (): void => tell(what, listener);

        group.add(heard);
        watchers.set(key, group);

        return () => {
            group.delete(heard);
        };
    };
    const chosen = (what: 'settings' | 'projectSettings', keyOf: (key: string) => string): PublicServer.ChosenSettings => ({
        get: async <Value extends PublicServer.SettingValue>(key: string) => (await options.storage.get(keyOf(key))) as Result<Value | undefined>,
        watch: (key, listener) => watchKey(`${what}.watch`, keyOf(key), listener)
    });
    const machineStore: PublicServer.KeyStore = {
        // What was set under the key, which only the extension knows the shape of.
        async get<Value>(key: string) {
            assertStorageKey('storage.machine.get', key);

            return (await options.storage.get(key)) as Result<Value | undefined>;
        },
        async set(key, value) {
            assertStorageKey('storage.machine.set', key);

            return options.storage.set(key, value);
        },
        async delete(key) {
            assertStorageKey('storage.machine.delete', key);

            return options.storage.delete(key);
        },
        keys: async () => mapResult(await options.storage.keys(), (keys) => extensionKeysIn(keys, null)),
        watch(key, listener) {
            assertStorageKey('storage.machine.watch', key);

            return watchKey('storage.machine.watch', key, listener);
        }
    };
    const project = createInProject({ id: provides.id, permissions, ask, chosen: (keyOf) => chosen('projectSettings', keyOf), tell });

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

    const server = withKnownOptions('server', {
        machine: {
            platform: options.platform,
            dataFolder: options.dataFolder,
            linuxRuntime: (wanted: { arch?: PublicServer.LinuxArch } = {}) => typed<PublicServer.LinuxRuntime>('machine.linuxRuntime', [wanted])
        },
        languageServers: {
            add: async (languageServer: PublicServer.LanguageServer) => mapResult(await ask('languages.add', [languageServer]), () => undefined)
        },
        projects: { list: () => typed<PublicServer.ProjectInfo[]>('projects.list', []) },
        inProject: project.inProject,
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
        defineAgentTool(tool: {
            id: string;
            description: string;
            parameters?: unknown;
            run(input: never, context: PublicServer.AgentToolContext): unknown;
        }): void {
            if (!permissions.has('tools.provide')) {
                throw new Error(TOOL_NEEDS_PERMISSION);
            }

            tools.set(tool.id, tool as { run(input: unknown, context: PublicServer.AgentToolContext): unknown });
            send({ type: 'tool', name: tool.id, description: tool.description, parameters: tool.parameters ?? { type: 'object', properties: {} } });
        },
        schedule(task: { id: string; every: string; run(): unknown }): void {
            if (!permissions.has('clock')) {
                throw new Error(SCHEDULE_NEEDS_CLOCK);
            }

            let running = false;

            options.clock.every(everyMs(task.every), async () => {
                if (running) {
                    return;
                }

                running = true;

                try {
                    await task.run();
                } catch (e) {
                    options.log.error(`${task.id} failed:`, e);
                } finally {
                    running = false;
                }
            });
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
                    : (payload) => ((payload as { project?: Ref }).project?.id === only ? (listener as Listener)(payload) : undefined);

            group.add(heard);
            listeners.set(name, group);
            send({ type: 'subscribe', name });

            // The machine tells a process of them once, so a listener that starts later hears here of those it told.
            if (name === 'project.opened' && openProjects.size > 0) {
                // Those open now: one that opens before the microtask runs reaches the listener by itself.
                const open = [...openProjects.keys()];

                queueMicrotask(() => {
                    for (const id of open) {
                        const payload = openProjects.get(id);

                        if (payload !== undefined && group.has(heard)) {
                            tell(name, () => heard(payload));
                        }
                    }
                });
            }

            return () => {
                // These two go on, since `openProjects` answers a listener that starts later and the machine watches nothing for them.
                if (group.delete(heard) && group.size === 0 && name !== 'project.opened' && name !== 'project.closed') {
                    send({ type: 'unsubscribe', name });
                }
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
        defineNodeContext<Data>(
            nodeType: string,
            read: (node: PublicServer.ExtensionNode<Data>, context: { project: PublicServer.ProjectInfo }) => Promise<{ text: string }[]> | { text: string }[]
        ): void {
            nodeContexts.set(nodeType, read as unknown as NodeContextReader);
        },
        storage: { machine: machineStore },
        settings: chosen('settings', machineSettingKey),
        secrets: {
            get: async (key: string) => (await options.secrets.get(key)) as Result<string | undefined>,
            set: (key: string, value: string) => options.secrets.set(key, value),
            delete: (key: string) => options.secrets.delete(key)
        },
        callerProject: () => callers.getStore() ?? null,
        ExtensionError,
        unwrap: unwrapExtensionResult,
        log: options.log
        // Held to the public types, so a change to one side breaks the check rather than an extension.
    } satisfies typeof PublicServer);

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
        readNodeContext: (node, project) => nodeContexts.get(node.type)?.(node, { project }) ?? [],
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
                let open = true;
                let ended: (() => void) | null = null;

                const end = (): void => {
                    open = false;
                    ended?.();
                };

                // There before `watch` answers, so a stop that comes meanwhile still ends it.
                launchWatches.set(key, end);

                let answered: unknown;

                try {
                    answered = await source.watch(project, () => {
                        if (open) {
                            send({ type: 'launchesChanged', source: id, projectId: project.id });
                        }
                    });
                } catch (e) {
                    open = false;

                    if (launchWatches.get(key) === end) {
                        launchWatches.delete(key);
                    }

                    throw e;
                }

                if (typeof answered !== 'function') {
                    options.log.error(`The watch of ${id} answered no function to stop it with`);
                } else if (open) {
                    ended = answered as () => void;
                } else {
                    answered();
                }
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
            const { project } = payload as { project?: Ref };

            if (name === 'project.opened' && project !== undefined) {
                openProjects.set(project.id, payload as object);
            } else if (name === 'project.closed' && project !== undefined) {
                openProjects.delete(project.id);
            }

            // A copy, since a `Set` goes on over what it gains: one that starts in a listener hears from the next event on.
            for (const listener of [...(listeners.get(name) ?? [])]) {
                tell(name, () => listener(payload));
            }
        },
        fileChanged: project.fileChanged,
        agentPiece: project.agentPiece,
        storageChanged(key) {
            for (const listener of [...(watchers.get(key) ?? [])]) {
                listener();
            }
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
