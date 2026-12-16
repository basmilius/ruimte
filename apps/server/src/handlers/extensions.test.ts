import { describe, expect, test } from 'bun:test';
import type { ProjectCanvasView, ProjectView } from '@ruimte/contracts';
import type { Dispatcher } from '../dispatcher.ts';
import type { ExtensionHost } from '../extensions/extension-host.ts';
import { ExtensionRefusal } from '../extensions/refusal.ts';
import { extensionsArea, type ExtensionHandlerDeps } from './extensions.ts';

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

    extensionsArea({ host: {} as ExtensionHost, ...deps, readChat: async () => ({ text: '', seq: 0, whole: true }) }).handlers?.(dispatcher);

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
            requirePermission: async (id: string, permission: string) => {
                if (id === 'acme.lean') {
                    throw new ExtensionRefusal('permission-denied', `${id} needs ${permission}`);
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

        extensionsArea({ host, ...deps, readChat }).handlers?.(dispatcher);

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

describe('extension.agentStream', () => {
    test('starts no CLI for a run stopped while its provider was looked up', async () => {
        const handlers = new Map<string, Handler>();
        const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
        const { promise: looked, resolve: lookUp } = Promise.withResolvers<unknown>();
        const provider = { kind: 'claude', name: 'Probe', command: ['ruimte-no-such-cli'], oneShotArgs: (prompt: string) => [prompt] };
        const deps = { providers: { oneShotProvider: () => looked }, folderOf: () => null } as unknown as ExtensionHandlerDeps;

        extensionsArea({ host: {} as ExtensionHost, ...deps, readChat: async () => ({ text: '', seq: 0, whole: true }) }).handlers?.(dispatcher);

        const stream = (handlers.get('extension.agentStream') as Handler)({ runId: 'run-1', prompt: 'Hi', projectId: 'project-1' }, {});

        await (handlers.get('extension.agentStop') as Handler)({ runId: 'run-1' }, {});
        lookUp(provider);

        expect(await stream).toEqual({});
    });
});
