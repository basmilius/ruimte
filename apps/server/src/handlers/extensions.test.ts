import { describe, expect, test } from 'bun:test';
import { EXTENSION_REQUEST_SCHEMAS, type ProjectCanvasView, type ProjectView } from '@ruimte/contracts';
import type { Dispatcher } from '../dispatcher.ts';
import type { ExtensionHost } from '../extensions/extension-host.ts';
import { ExtensionRefusal } from '../extensions/refusal.ts';
import { extensionsArea, HELD_PROJECT_REQUESTS, type ExtensionHandlerDeps } from './extensions.ts';

type Handler = (payload: unknown, client: unknown) => Promise<unknown>;

function canvas(id: string, ...nodeIds: string[]): ProjectView {
    const nodes: ProjectCanvasView['nodes'] = nodeIds.map((nodeId) => ({
        id: nodeId,
        kind: 'note',
        title: nodeId,
        body: `Body of ${nodeId}`,
        x: 0,
        y: 0,
        w: 100,
        h: 100
    }));

    return { kind: 'canvas', id, name: id, nodes, texts: [], edges: [], layouts: [] };
}

function agentsCanvas(): ProjectView {
    const at = { x: 0, y: 0, w: 100, h: 100 };

    return {
        kind: 'canvas',
        id: 'agents',
        name: 'agents',
        nodes: [
            { id: 'shell', kind: 'terminal', title: 'Shell', ...at },
            { id: 'helper', kind: 'chat', title: 'Helper', ...at }
        ],
        texts: [],
        edges: [],
        layouts: []
    } as ProjectView;
}

/* What `extension.contextRead` answers over three canvases, by source id, with every source it read in `reads`. */
function contextRead(reads: string[] = []): (of: { nodeIds?: string[]; viewId?: string; kind?: string }) => Promise<string[]> {
    const handlers = new Map<string, Handler>();
    const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
    const deps = {
        viewsOf: () => [canvas('plan', 'a1', 'a2'), canvas('notes', 'b1'), agentsCanvas()],
        folderOf: () => '/work',
        readSource: async (source: { id: string; text?: string }) => {
            reads.push(source.id);

            return source.text ?? '';
        }
    } as unknown as ExtensionHandlerDeps;

    extensionsArea({
        host: {} as ExtensionHost,
        ...deps,
        readChat: async () => ({ text: '', seq: 0, whole: true }),
        chatDocument: async () => null
    }).handlers?.(dispatcher);

    return async (of) => {
        const { sources } = (await (handlers.get('extension.contextRead') as Handler)({ projectId: 'project-1', ...of }, {})) as { sources: { id: string }[] };

        return sources.map((source) => source.id);
    };
}

describe('extension.contextRead', () => {
    test('reads each node it names and every node on the view it names, once, and nothing when it names neither', async () => {
        const read = contextRead();

        expect(await read({})).toEqual([]);
        expect(await read({ nodeIds: ['b1'] })).toEqual(['b1']);
        expect(await read({ viewId: 'plan' })).toEqual(['a1', 'a2']);
        expect(await read({ nodeIds: ['a1', 'b1'], viewId: 'plan' })).toEqual(['a1', 'a2', 'b1']);
    });

    test('never reads a node of another kind than the one asked, so a terminal read cannot reach a chat', async () => {
        const reads: string[] = [];
        const read = contextRead(reads);

        expect(await read({ nodeIds: ['helper'], kind: 'terminal' })).toEqual([]);
        expect(reads).toEqual([]);
        expect(await read({ viewId: 'agents', kind: 'terminal' })).toEqual(['shell']);
        expect(reads).toEqual(['shell']);
    });
});

describe('the permission of the extension a client asks for', () => {
    /* The five requests a client makes for an extension, on a host where `acme.lean` has no permission and `acme.full` all of them. */
    function requests(reached: string[]) {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
        const host = {
            calls: {
                requirePermission: async (id: string, permission: string) => {
                    if (id === 'acme.lean') {
                        throw new ExtensionRefusal('permission-denied', `${id} needs ${permission}`);
                    }
                }
            }
        } as unknown as ExtensionHost;
        const deps = {
            viewsOf: () => {
                reached.push('context');

                return [agentsCanvas()];
            },
            folderOf: () => '/work',
            readSource: async () => '',
            providers: {
                oneShotProvider: () => {
                    reached.push('agent');

                    throw new Error('No CLI in this test');
                }
            },
            databaseQuery: async () => {
                reached.push('database');

                return { columns: [], rows: [], hasMore: false };
            }
        } as unknown as ExtensionHandlerDeps;
        const readChat = async () => {
            reached.push('chat');

            return { text: '', seq: 0, whole: true };
        };

        extensionsArea({ host, ...deps, readChat, chatDocument: async () => null }).handlers?.(dispatcher);

        return (type: string, payload: object) => (handlers.get(type) as Handler)(payload, { id: 'client-1' });
    }

    const ASKS: [string, object, string][] = [
        ['extension.chatRead', { chatId: 'helper' }, 'chats.read'],
        ['extension.contextRead', { projectId: 'project-1', nodeIds: ['shell'], kind: 'terminal' }, 'terminals.read'],
        ['extension.contextRead', { projectId: 'project-1', nodeIds: ['helper'], kind: 'chat' }, 'chats.read'],
        ['extension.contextRead', { projectId: 'project-1', viewId: 'agents' }, 'context.read'],
        ['extension.agentRun', { projectId: 'project-1', prompt: 'Hi' }, 'agents.run'],
        ['extension.agentStream', { projectId: 'project-1', prompt: 'Hi', runId: 'run-1' }, 'agents.run'],
        ['extension.databaseQuery', { projectId: 'project-1', connection: 'local', sql: 'select 1' }, 'database.read']
    ];

    test.each(ASKS)('refuses %s for an extension without %s before it reads or runs anything', async (type, payload, permission) => {
        const reached: string[] = [];
        const ask = requests(reached);

        await expect(ask(type, { id: 'acme.lean', ...payload })).rejects.toMatchObject({ code: 'permission-denied', message: `acme.lean needs ${permission}` });
        expect(reached).toEqual([]);
    });

    test.each(ASKS)('answers %s for an extension with its permission, and for a client that names no extension', async (type, payload) => {
        const reached: string[] = [];
        const ask = requests(reached);
        const answered = async (named: object) => {
            await ask(type, { ...named, ...payload }).catch(() => undefined);

            return reached.splice(0).length;
        };

        expect(await answered({ id: 'acme.full' })).toBe(1);
        expect(await answered({})).toBe(1);
    });
});

describe('a request about a project', () => {
    /* What each request of the area answers a client that has `project-1` open and nothing else. */
    function asked(reached: string[]) {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
        // Any call of the host is one that got past the project.
        const past = new Proxy({}, { get: (_target, name) => async () => void reached.push(String(name)) });
        const host = { ...{ composerItems: null }, calls: past } as unknown as ExtensionHost;
        const deps = {
            projectHeldBy: async (clientId: string, projectId: string) =>
                clientId === 'client-1' && projectId === 'project-1' ? { id: projectId, name: 'Shop', folder: '/work' } : null,
            projectOf: async () => void reached.push('projectOf'),
            terminalProfiles: async () => void reached.push('terminalProfiles')
        } as unknown as ExtensionHandlerDeps;

        extensionsArea({ host, ...deps, readChat: async () => ({ text: '', seq: 0, whole: true }), chatDocument: async () => null }).handlers?.(dispatcher);

        return (type: string, projectId: string) =>
            (handlers.get(type) as Handler)({ id: 'acme.probe', projectId, call: 'views.list', args: [] }, { id: 'client-1' });
    }

    test.each([...HELD_PROJECT_REQUESTS])('refuses %s of a project the client does not have open, before it reaches anything', async (type) => {
        const reached: string[] = [];
        const ask = asked(reached);

        await expect(ask(type, 'project-2')).rejects.toMatchObject({ code: 'unavailable' });
        expect(reached).toEqual([]);

        await ask(type, 'project-1').catch(() => undefined);

        expect(reached.length).toBeGreaterThan(0);
    });

    test('is held to one the client has open, but for those a released client already asked and a watch, which is judged per event', () => {
        const naming = Object.entries(EXTENSION_REQUEST_SCHEMAS).flatMap(([type, { payload }]) =>
            'shape' in payload && 'projectId' in payload.shape ? [type] : []
        );

        expect(naming.filter((type) => !(HELD_PROJECT_REQUESTS as ReadonlySet<string>).has(type)).sort()).toEqual([
            'extension.action',
            'extension.agentRun',
            'extension.agentStart',
            'extension.agentStream',
            // Answers without a project rather than not at all.
            'extension.call',
            'extension.contextRead',
            'extension.databaseQuery',
            'extension.unwatch',
            'extension.watch'
        ]);
    });
});

describe('extension.chatDocument', () => {
    test('answers a chat for an export, with the tail asked, and not-found for a chat this machine does not keep', async () => {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
        const asked: [string, number | null][] = [];
        const chatDocument = async (chatId: string, tail: number | null) => {
            asked.push([chatId, tail]);

            return chatId === 'talk' ? { plans: [], items: [] } : null;
        };

        extensionsArea({
            host: {} as ExtensionHost,
            ...({} as ExtensionHandlerDeps),
            readChat: async () => ({ text: '', seq: 0, whole: true }),
            chatDocument
        }).handlers?.(dispatcher);

        const read = handlers.get('extension.chatDocument') as Handler;

        expect(await read({ chatId: 'talk' }, {})).toEqual({ plans: [], items: [] });
        expect(await read({ chatId: 'talk', tail: 40 }, {})).toEqual({ plans: [], items: [] });
        await expect(read({ chatId: 'gone' }, {})).rejects.toMatchObject({ code: 'not-found' });
        expect(asked).toEqual([
            ['talk', null],
            ['talk', 40],
            ['gone', null]
        ]);
    });
});

describe('a run of an agent in a project this machine does not know', () => {
    test.each(['extension.agentRun', 'extension.agentStream'])('answers %s with not-found and looks for no CLI', async (type) => {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (name: string, handler: Handler) => void handlers.set(name, handler) } as unknown as Dispatcher;
        const looked: string[] = [];
        const oneShotProvider = () => {
            looked.push(type);

            throw new Error('No CLI in this test');
        };
        const deps = { providers: { oneShotProvider }, folderOf: () => null } as unknown as ExtensionHandlerDeps;

        extensionsArea({
            host: {} as ExtensionHost,
            ...deps,
            readChat: async () => ({ text: '', seq: 0, whole: true }),
            chatDocument: async () => null
        }).handlers?.(dispatcher);

        const asked = (handlers.get(type) as Handler)({ runId: 'run-1', prompt: 'Hi', projectId: 'gone' }, { id: 'client-1' });

        await expect(asked).rejects.toMatchObject({ code: 'not-found' });
        expect(looked).toEqual([]);
    });
});

describe('extension.agentStream', () => {
    test('starts no CLI for a run stopped while its provider was looked up', async () => {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
        const { promise: looked, resolve: lookUp } = Promise.withResolvers<unknown>();
        const provider = { kind: 'claude', name: 'Probe', command: ['ruimte-no-such-cli'], oneShotArgs: (prompt: string) => [prompt] };
        const deps = { providers: { oneShotProvider: () => looked }, folderOf: () => '/work' } as unknown as ExtensionHandlerDeps;

        extensionsArea({
            host: {} as ExtensionHost,
            ...deps,
            readChat: async () => ({ text: '', seq: 0, whole: true }),
            chatDocument: async () => null
        }).handlers?.(dispatcher);

        const stream = (handlers.get('extension.agentStream') as Handler)({ runId: 'run-1', prompt: 'Hi', projectId: 'project-1' }, {});

        await (handlers.get('extension.agentStop') as Handler)({ runId: 'run-1' }, {});
        lookUp(provider);

        expect(await stream).toEqual({});
    });
});
