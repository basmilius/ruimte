import { cliExecutable, type ChatProvider } from '@adecore/agents/providers';
import {
    type ContextSource,
    type ExtensionDatabaseValue,
    type ExtensionProjectCall,
    type ExtensionTerminalProfile,
    type ProjectView,
    type RequestType
} from '@ruimte/contracts';
import type { FoundFiles, VersionedText } from '../../../../packages/extension/project';
import type { Area } from '../area.ts';
import type { ChatDocument } from '../context/context-store.ts';
import { type Dispatcher } from '../dispatcher.ts';
import { readContext } from '../extensions/calls/context.ts';
import type { ExtensionChatThread } from '../extensions/chat-changes.ts';
import type { ExtensionHost, ExtensionProject } from '../extensions/extension-host.ts';
import type { NotificationChannels } from '../extensions/notification-channels.ts';
import type { ExtensionProjectEvents } from '../extensions/project-events.ts';
import { asExtensionRefusal, ExtensionRefusal, unknownProject } from '../extensions/refusal.ts';
import { oneShotProvider, oneShotRun, runOneShot } from '../git/one-shot.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { sendEvent } from '../wire.ts';

const AGENT_RUN_TIMEOUT_MS = 180_000;
const STDERR_TAIL_CHARS = 2_000;

export interface ExtensionHandlerDeps {
    events: ExtensionProjectEvents;
    viewsOf(projectId: string): readonly ProjectView[] | null;
    folderOf(projectId: string): string | null;
    readSource(source: ContextSource, projectId: string): Promise<string>;
    providers: ProviderRegistry;
    terminalProfiles(projectId: string): Promise<ExtensionTerminalProfile[]>;
    notificationChannels: Pick<NotificationChannels, 'list' | 'set'>;
    /* A project as an extension is told of it; rejects for one this machine does not have. */
    projectOf(projectId: string): Promise<ExtensionProject>;
    /* The project a client says is in front of it, or null for one that client does not have open here. */
    projectHeldBy(clientId: string, projectId: string): Promise<ExtensionProject | null>;
    databaseQuery(projectId: string, connection: string, sql: string): Promise<{ columns: string[]; rows: ExtensionDatabaseValue[][]; hasMore: boolean }>;
}

interface ExtensionsDeps extends ExtensionHandlerDeps {
    host: ExtensionHost;
    readChat(chatId: string, since?: number): Promise<ExtensionChatThread>;
    /* A chat for an export, or null when there is none. */
    chatDocument(chatId: string, tail: number | null): Promise<ChatDocument | null>;
}

/* An `agentStop` for a run, also one that comes before its CLI started. */
class StreamStop {
    stopped = false;

    private child: { kill(): void } | null = null;

    started(child: { kill(): void }): void {
        this.child = child;

        // A stop that came while the CLI started.
        if (this.stopped) {
            child.kill();
        }
    }

    kill(): void {
        this.stopped = true;
        this.child?.kill();
    }
}

/*
 * The runs under way, each by the client that started it and its run id: a client chooses the id, so another client's
 * stop or a second run under the same id never reaches a run that is not its own.
 */
class AgentStreams {
    private readonly runs = new Map<string, StreamStop>();

    claim(clientId: string, runId: string): StreamStop {
        const key = AgentStreams.keyOf(clientId, runId);

        if (this.runs.has(key)) {
            throw new ExtensionRefusal('refused', `A run ${runId} is already under way`);
        }

        const stop = new StreamStop();

        this.runs.set(key, stop);

        return stop;
    }

    release(clientId: string, runId: string, stop: StreamStop): void {
        const key = AgentStreams.keyOf(clientId, runId);

        if (this.runs.get(key) === stop) {
            this.runs.delete(key);
        }
    }

    stop(clientId: string, runId: string): void {
        this.runs.get(AgentStreams.keyOf(clientId, runId))?.kill();
    }

    private static keyOf(clientId: string, runId: string): string {
        return JSON.stringify([clientId, runId]);
    }
}

/* The last `limit` characters of a stream, read to its end so the process never waits on a full pipe. */
async function tailOf(stream: ReadableStream<Uint8Array>, limit: number): Promise<string> {
    const decoder = new TextDecoder();
    let tail = '';

    for await (const piece of stream) {
        tail = `${tail}${decoder.decode(piece, { stream: true })}`.slice(-limit);
    }

    return tail;
}

/* One process that reads a prompt and prints an answer, for `agents.run` through the machine, in the folder of its project. */
export async function runExtensionPrompt(
    providers: ProviderRegistry,
    folder: string,
    options: { prompt: string; provider?: string | undefined },
    signal?: AbortSignal
): Promise<{ text: string }> {
    const provider = await oneShotProvider(
        providers,
        options.provider === undefined ? {} : { provider: options.provider as ChatProvider['kind'] },
        'answer an extension'
    );

    signal?.throwIfAborted();

    // The extension let go of the answer, so the CLI it waited on stops.
    const onSpawn = (kill: () => void): void => {
        if (signal?.aborted === true) {
            kill();
        } else {
            signal?.addEventListener('abort', kill, { once: true });
        }
    };
    const result = await runOneShot(provider, folder, options.prompt, AGENT_RUN_TIMEOUT_MS, { onSpawn });

    if (result.code !== 0) {
        throw new Error(`${provider.name} did not answer: ${result.stderr.trim()}`);
    }

    return { text: result.stdout };
}

/* The same process read as it writes, each piece handed to `chunk`, for `agents.stream` of a client and of `server/`. A run that was stopped ends without a word. */
async function streamExtensionPrompt(
    providers: ProviderRegistry,
    folder: string,
    options: { prompt: string; provider?: string | undefined },
    stop: StreamStop,
    chunk: (text: string) => void
): Promise<void> {
    const provider = await oneShotProvider(
        providers,
        options.provider === undefined ? {} : { provider: options.provider as ChatProvider['kind'] },
        'answer an extension'
    );
    const run = oneShotRun(provider, options.prompt);

    if (run === null) {
        throw new ExtensionRefusal('unavailable', `${provider.name} cannot answer a single prompt`);
    }

    if (stop.stopped) {
        return;
    }

    const child = Bun.spawn([cliExecutable(provider), ...run.args], {
        cwd: folder,
        ...(run.env === undefined ? {} : { env: { ...process.env, ...run.env } }),
        stdin: run.stdin === undefined ? 'ignore' : new TextEncoder().encode(run.stdin),
        stdout: 'pipe',
        stderr: 'pipe'
    });
    const stderr = tailOf(child.stderr, STDERR_TAIL_CHARS).catch(() => '');
    const decoder = new TextDecoder();
    let timedOut = false;
    // Whoever asked has no deadline of its own, so the run gets the one `extension.agentRun` has.
    const timer = setTimeout(() => {
        timedOut = true;
        child.kill();
    }, AGENT_RUN_TIMEOUT_MS);

    stop.started(child);

    try {
        for await (const piece of child.stdout) {
            chunk(decoder.decode(piece, { stream: true }));
        }

        await child.exited;
    } finally {
        clearTimeout(timer);

        // A read that broke off leaves the process running otherwise.
        if (child.exitCode === null && child.signalCode === null) {
            child.kill();
        }
    }

    if (timedOut) {
        throw new ExtensionRefusal('timeout', `${provider.name} did not answer within ${AGENT_RUN_TIMEOUT_MS / 1000} seconds`);
    }

    // A CLI that is not signed in prints nothing and exits with a code. One that was stopped has none.
    if (child.exitCode !== null && child.exitCode !== 0) {
        throw new ExtensionRefusal('failed', `${provider.name} did not answer: ${(await stderr).trim()}`);
    }
}

/* The stream of a run `server/` asked for, which stops with the signal of its ask. */
export async function streamServerPrompt(
    providers: ProviderRegistry,
    folder: string,
    options: { prompt: string; provider?: string | undefined },
    chunk: (text: string) => void,
    signal: AbortSignal
): Promise<void> {
    const stop = new StreamStop();
    const kill = (): void => stop.kill();

    if (signal.aborted) {
        return;
    }

    signal.addEventListener('abort', kill, { once: true });

    try {
        await streamExtensionPrompt(providers, folder, options, stop, chunk);
    } finally {
        signal.removeEventListener('abort', kill);
    }
}

/*
 * A list and a call are for any client let in. What changes what runs on this machine takes its owner. A request an
 * extension makes fails under an `ExtensionErrorCode`, which its client hands it as a Result.
 */
export function extensionsArea(deps: ExtensionsDeps): Area {
    const { host } = deps;

    return {
        name: 'extensions',
        sources: [host, deps.events],
        holders: [deps.events],
        handlers: (dispatcher) => {
            const extensionDispatcher = forExtension(dispatcher, deps);

            registerExtensionCalls(extensionDispatcher, host, deps);
            registerExtensionAdmin(dispatcher, host);
            // The text of one chat as `chats.read` gives it, so a chat in a view of its own reads as well.
            dispatcher.register('extension.chatRead', async ({ id, chatId, since }) => {
                await permitted(host, id, 'chats.read');

                return deps.readChat(chatId, since);
            });
            // What `server/` of the extensions offers after `#` and `/`, for a client that did not load their `client/`.
            extensionDispatcher.register('extension.composerItems', async ({ projectId }) => host.composerItems(await deps.projectOf(projectId)));
            extensionDispatcher.register('extension.referenceRead', async ({ projectId, extension, reference, id, name }) => ({
                text: await host.readReference(extension, reference, { id, name }, await deps.projectOf(projectId))
            }));
            extensionDispatcher.register('extension.commandExpand', async ({ projectId, extension, name, args }) => ({
                text: await host.expandCommand(extension, name, args, await deps.projectOf(projectId))
            }));
            // Owner only: a channel carries word of a person's agents out of Ruimte, so only the app on this machine turns one on.
            dispatcher.register('extension.notificationChannels', async () => ({ channels: await deps.notificationChannels.list() }), { owner: true });
            dispatcher.register(
                'extension.notificationChannelSet',
                ({ extension, channel, on }) => {
                    deps.notificationChannels.set(extension, channel, on);

                    return {};
                },
                { owner: true }
            );
            // The same chat for a render, which the client draws as its thread does.
            dispatcher.register('extension.chatDocument', async ({ chatId, tail }) => {
                const document = await deps.chatDocument(chatId, tail ?? null);

                if (document === null) {
                    throw new ExtensionRefusal('not-found', `No chat ${chatId} on this machine`);
                }

                return document;
            });
        },
        stop: [{ phase: 'drain', label: 'Stopping extensions', run: () => host.stopAll() }]
    };
}

/*
 * The requests that reach into the project they name, which a client may only ask of one it has open. The others with a
 * `projectId` went out before this rule and answer a client that asks them of any project; `extension.watch` is judged
 * per event (`ExtensionProjectEvents`).
 */
export const HELD_PROJECT_REQUESTS: ReadonlySet<RequestType> = new Set<RequestType>([
    'extension.projectCall',
    'extension.composerItems',
    'extension.referenceRead',
    'extension.commandExpand',
    'extension.terminalProfiles',
    'extension.terminalOpen',
    'extension.fileRead',
    'extension.fileWrite',
    'extension.fileFind',
    'extension.fileCheck',
    'extension.fileView'
]);

/* Registers on `dispatcher` with every failure turned into an `ExtensionRefusal`, and held to a project the client has open. */
function forExtension(dispatcher: Dispatcher, { projectHeldBy }: Pick<ExtensionHandlerDeps, 'projectHeldBy'>): Pick<Dispatcher, 'register'> {
    return {
        register(type, handler, options) {
            dispatcher.register(
                type,
                async (payload, client) => {
                    try {
                        if (HELD_PROJECT_REQUESTS.has(type)) {
                            const { projectId } = payload as { projectId: string };

                            if ((await projectHeldBy(client.id, projectId)) === null) {
                                throw new ExtensionRefusal('unavailable', `This client does not have the project ${projectId} open`);
                            }
                        }

                        return await handler(payload, client);
                    } catch (e) {
                        throw asExtensionRefusal(e);
                    }
                },
                options
            );
        }
    };
}

/*
 * Holds a request to the permission of the extension its client names, as the file requests are held. A client of
 * 0.32.0-beta.13 names none, and checks the permission alone.
 */
async function permitted(host: Pick<ExtensionHost, 'calls'>, id: string | undefined, permission: string): Promise<void> {
    if (id !== undefined) {
        await host.calls.requirePermission(id, permission);
    }
}

/* What a read of nodes takes: a terminal's screen `terminals.read`, a chat's thread `chats.read`, anything else `context.read`. */
function contextPermission(kind: string | undefined): string {
    if (kind === 'terminal') {
        return 'terminals.read';
    }

    return kind === 'chat' ? 'chats.read' : 'context.read';
}

function registerExtensionCalls(dispatcher: Pick<Dispatcher, 'register'>, host: ExtensionHost, deps: ExtensionHandlerDeps): void {
    dispatcher.register('extension.contextRead', async (payload) => {
        await permitted(host, payload.id, contextPermission(payload.kind));

        const folder = deps.folderOf(payload.projectId);
        const views = deps.viewsOf(payload.projectId);

        if (views === null || folder === null) {
            throw unknownProject(payload.projectId);
        }

        return { sources: await readContext(deps, { views: [...views] }, { projectId: payload.projectId, folder }, payload) };
    });

    /* A prompt reads the folder it runs in, so one for a project that is not here runs nowhere. */
    const runFolderOf = (projectId: string): string => {
        const folder = deps.folderOf(projectId);

        if (folder === null) {
            throw unknownProject(projectId);
        }

        return folder;
    };

    const streams = new AgentStreams();

    // One process that reads a prompt and prints an answer, on the person's own CLI and plan. With a `runId`, `agentStop` stops it.
    dispatcher.register('extension.agentRun', async (payload, client) => {
        // Taken before the first await, as for a stream.
        const stop = payload.runId === undefined ? null : streams.claim(client.id, payload.runId);

        try {
            await permitted(host, payload.id, 'agents.run');

            const folder = runFolderOf(payload.projectId);
            const options = payload.provider === undefined ? {} : { provider: payload.provider as ChatProvider['kind'] };
            const provider = await oneShotProvider(deps.providers, options, 'answer an extension');
            // A stop that came before the CLI started ends it as it starts.
            const result = await runOneShot(provider, folder, payload.prompt, AGENT_RUN_TIMEOUT_MS, {
                ...options,
                ...(stop === null ? {} : { onSpawn: (kill: () => void) => stop.started({ kill }) })
            });

            if (stop?.stopped === true) {
                throw new ExtensionRefusal('failed', 'The extension stopped the run');
            }

            if (result.code !== 0) {
                throw new Error(`${provider.name} did not answer: ${result.stderr.trim()}`);
            }

            return { text: result.stdout };
        } finally {
            if (stop !== null && payload.runId !== undefined) {
                streams.release(client.id, payload.runId, stop);
            }
        }
    });

    // The same process as above, read as it writes rather than when it is done, its pieces only to the client that asked.
    dispatcher.register('extension.agentStream', async (payload, client) => {
        // Taken before the first await, so an `agentStop` that comes while the provider is looked up still lands.
        const stop = streams.claim(client.id, payload.runId);

        try {
            await permitted(host, payload.id, 'agents.run');

            await streamExtensionPrompt(deps.providers, runFolderOf(payload.projectId), payload, stop, (text) => {
                if (client.closed !== true) {
                    sendEvent(client, 'extension.agentChunk', { runId: payload.runId, text });
                }
            });

            return {};
        } finally {
            streams.release(client.id, payload.runId, stop);
        }
    });

    // Any other call of `ProjectApi`, which the client's window does not answer itself.
    dispatcher.register('extension.projectCall', async ({ id, projectId, call, args, runId }, client) => {
        const stop = runId === undefined ? null : streams.claim(client.id, runId);
        const abort = new AbortController();

        stop?.started({ kill: () => abort.abort() });

        try {
            return { value: await host.calls.callFor(id, { projectId, call, args, signal: abort.signal }) };
        } finally {
            if (stop !== null && runId !== undefined) {
                streams.release(client.id, runId, stop);
            }
        }
    });
    dispatcher.register('extension.watch', async (watch, client) => {
        await deps.events.watch(client.id, watch);

        return {};
    });
    dispatcher.register('extension.unwatch', async (watch, client) => {
        deps.events.unwatch(client.id, watch);

        return {};
    });

    dispatcher.register('extension.action', async ({ id, projectId, action, input }) => ({ output: await host.calls.runAction(id, projectId, action, input) }));
    dispatcher.register('extension.clientFiles', ({ id }) => host.clientFiles(id));

    dispatcher.register('extension.agentStart', async ({ id, ...start }) => host.calls.startAgent(id, start));

    dispatcher.register('extension.terminalProfiles', async ({ projectId }) => ({ profiles: await deps.terminalProfiles(projectId) }));
    dispatcher.register('extension.terminalOpen', async ({ id, ...start }) => host.calls.openTerminal(id, start));

    dispatcher.register('extension.agentStop', async (payload, client) => {
        streams.stop(client.id, payload.runId);

        return {};
    });

    dispatcher.register('extension.databaseQuery', async (payload) => {
        await permitted(host, payload.id, 'database.read');

        return deps.databaseQuery(payload.projectId, payload.connection, payload.sql);
    });

    dispatcher.register('extension.list', async () => ({ extensions: await host.list() }));

    dispatcher.register('extension.call', async ({ id, method, args, projectId, language }, client) => {
        const caller = projectId === undefined ? null : await deps.projectHeldBy(client.id, projectId);

        return { result: await host.call(id, method, args, caller, language) };
    });

    const run = async <Value>(id: string, projectId: string, call: ExtensionProjectCall, args: unknown[]): Promise<Value> =>
        (await host.calls.callFor(id, { projectId, call, args })) as Value;

    dispatcher.register('extension.fileRead', ({ id, projectId, path }) => run<VersionedText>(id, projectId, 'files.readText', [path, { version: true }]));
    dispatcher.register('extension.fileWrite', async ({ id, projectId, path, text, version }) => ({
        version: await run<string>(id, projectId, 'files.write', [path, text, { version }])
    }));
    dispatcher.register('extension.fileFind', ({ id, projectId, ...options }) => run<FoundFiles>(id, projectId, 'files.find', [options]));
    dispatcher.register('extension.fileCheck', ({ id, projectId, path }) => host.calls.checkFile(id, projectId, path));
    dispatcher.register('extension.fileView', ({ id, projectId, path }) => host.calls.viewFile(id, projectId, path));

    dispatcher.register('extension.storageGet', async (payload) => ({ value: await host.storageGet(payload.id, payload.key) }));
    dispatcher.register('extension.storageSet', async (payload) => {
        await host.storageSet(payload.id, payload.key, payload.value);

        return {};
    });
    dispatcher.register('extension.storageKeys', async ({ id }) => ({ keys: await host.storageKeys(id) }));
}

function registerExtensionAdmin(dispatcher: Dispatcher, host: ExtensionHost): void {
    dispatcher.register(
        'extension.log',
        async (payload) => {
            await host.appendDevLog(payload.id, payload.text);

            return {};
        },
        { owner: true }
    );

    dispatcher.register('extension.install', (payload) => host.install(payload.pack), { owner: true });

    dispatcher.register(
        'extension.remove',
        async (payload) => {
            await host.remove(payload.id);

            return {};
        },
        { owner: true }
    );

    dispatcher.register(
        'extension.setEnabled',
        async (payload) => {
            await host.setEnabled(payload.id, payload.enabled);

            return {};
        },
        { owner: true }
    );
}
