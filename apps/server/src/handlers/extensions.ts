import type { Clock } from '@adecore/agents/coordination';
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
import { RunStop, runPrompt, streamPrompt } from '../extensions/prompt-runs.ts';
import { asExtensionRefusal, ExtensionRefusal, unknownProject } from '../extensions/refusal.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { sendEvent } from '../wire.ts';

export interface ExtensionHandlerDeps {
    events: ExtensionProjectEvents;
    viewsOf(projectId: string): readonly ProjectView[] | null;
    folderOf(projectId: string): string | null;
    readSource(source: ContextSource, projectId: string): Promise<string>;
    providers: ProviderRegistry;
    /* Decides how long a prompt may run, and how long a CLI that was told to end may take. */
    clock: Clock;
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

/*
 * The runs under way, each by the client that started it and its run id: a client chooses the id, so another client's
 * stop or a second run under the same id never reaches a run that is not its own.
 */
class AgentStreams {
    private readonly runs = new Map<string, RunStop>();

    claim(clientId: string, runId: string): RunStop {
        const key = AgentStreams.keyOf(clientId, runId);

        if (this.runs.has(key)) {
            throw new ExtensionRefusal('refused', `A run ${runId} is already under way`);
        }

        const stop = new RunStop();

        this.runs.set(key, stop);

        return stop;
    }

    release(clientId: string, runId: string, stop: RunStop): void {
        const key = AgentStreams.keyOf(clientId, runId);

        if (this.runs.get(key) === stop) {
            this.runs.delete(key);
        }
    }

    stop(clientId: string, runId: string): void {
        this.runs.get(AgentStreams.keyOf(clientId, runId))?.kill();
    }

    /* A client that goes leaves nobody to read its runs: it comes back under another id. */
    stopAllOf(clientId: string): void {
        for (const [key, stop] of this.runs) {
            if ((JSON.parse(key) as [string, string])[0] === clientId) {
                stop.kill();
            }
        }
    }

    private static keyOf(clientId: string, runId: string): string {
        return JSON.stringify([clientId, runId]);
    }
}

/*
 * A list and a call are for any client let in. What changes what runs on this machine takes its owner. A request an
 * extension makes fails under an `ExtensionErrorCode`, which its client hands it as a Result.
 */
export function extensionsArea(deps: ExtensionsDeps): Area {
    const { host } = deps;
    const streams = new AgentStreams();

    return {
        name: 'extensions',
        sources: [host, deps.events],
        holders: [deps.events],
        handlers: (dispatcher) => {
            const extensionDispatcher = forExtension(dispatcher, deps);

            registerExtensionCalls(extensionDispatcher, host, deps, streams);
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
        closed: (clientId) => streams.stopAllOf(clientId),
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
    'extension.fileView',
    'extension.diffCheck'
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

function registerExtensionCalls(dispatcher: Pick<Dispatcher, 'register'>, host: ExtensionHost, deps: ExtensionHandlerDeps, streams: AgentStreams): void {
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

    // One process that reads a prompt and prints an answer, on the person's own CLI and plan. With a `runId`, `agentStop` stops it.
    dispatcher.register('extension.agentRun', async (payload, client) => {
        // Taken before the first await, as for a stream.
        const stop = payload.runId === undefined ? new RunStop() : streams.claim(client.id, payload.runId);

        try {
            await permitted(host, payload.id, 'agents.run');

            return await runPrompt(deps, runFolderOf(payload.projectId), payload, stop);
        } finally {
            if (payload.runId !== undefined) {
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

            await streamPrompt(deps, runFolderOf(payload.projectId), payload, stop, (text) => {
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
    dispatcher.register('extension.diffCheck', ({ id, projectId, path, repository = '.', staged = false }) =>
        host.calls.checkDiff(id, projectId, path, repository, staged)
    );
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
