import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActionResult } from '@ruimte/actions';
import { serverActionCall } from '../actions/context.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import { type AgentHost } from '../agent-calls/host.ts';
import { projectReach, reachedPlace } from '../agent-calls/reach.ts';
import { ContextRefusal } from '../context/context-store.ts';
import { agentHostFixture, type CanvasFixture } from './agent-host-fixture-test-helpers.ts';

let fx: CanvasFixture;

beforeEach(async () => {
    fx = await agentHostFixture();
});

afterEach(async () => {
    await fx.dispose();
});

describe('reading what a # points at in another form', () => {
    async function read(caller: string, input: { sourceId: string; form?: 'elements' | 'image' | null }, hostValue: AgentHost = fx.host()) {
        return serverActions.execute(
            'context.read',
            { tail: null, subagent: null, viewId: null, ...input },
            serverActionCall(hostValue, fx.store.locate(caller), caller)
        );
    }

    function textOf(result: ActionResult<'context.read'>): string {
        return result.status === 'completed' ? result.output.text : `${result.status} ${result.status === 'failed' ? result.error.code : ''}`;
    }

    test('a canvas reads as an overview of its nodes, texts and lines', async () => {
        await fx.pointAt('chat-1', ['main']);
        expect(textOf(await read('chat-1', { sourceId: 'main' }))).toBe(
            [
                '# Canvas "Canvas"',
                '',
                '## Nodes',
                '',
                '- term-1 terminal "shell" at 0,0, 560x360',
                '- note-1 note "Plan\\twith a tab" at 0,601, 320x240',
                '',
                '## Texts',
                '',
                '- text-1 "hi" at 0,0',
                '',
                '## Lines',
                '',
                'None.'
            ].join('\n')
        );
    });

    test('a drawing reads as its revision and its elements', async () => {
        await fx.pointAt('chat-1', ['sketch-1']);
        await fx.invoke(
            'view_drawing',
            { view_id: 'sketch-1', revision: '0', edit: '{"add":[{"kind":"note","x":1,"y":2,"w":3,"h":4,"text":"Hi","fillColor":"yellow"}]}' },
            'chat'
        );
        const json = JSON.parse(textOf(await read('chat-1', { sourceId: 'sketch-1', form: 'elements' }))) as { revision: number; elements: unknown[] };
        expect(json.revision).toBe(1);
        expect(json.elements).toEqual([
            { id: expect.stringMatching(/^el-/), kind: 'note', box: { x: 1, y: 2, w: 3, h: 4 }, stroke: 'ink', fillColor: 'yellow', text: 'Hi' }
        ]);
        await fx.pointAt('chat-1', ['sketch-1', 'main']);
        expect(textOf(await read('chat-1', { sourceId: 'main', form: 'elements' }))).toBe('failed bad-arguments');
    });

    test('a database view names its table and the command that reads it, or says its connection is not here', async () => {
        await fx.store.mutate(fx.projectId, (current) => ({
            content: {
                ...current,
                views: [
                    ...current.views,
                    {
                        kind: 'database',
                        id: 'orders',
                        name: 'Orders',
                        connectionId: 'shop-1',
                        schema: 'shop',
                        table: 'orders',
                        mode: 'data',
                        where: 'total > 10'
                    },
                    { kind: 'database', id: 'far', name: 'Far', connectionId: 'elsewhere-1', schema: '', table: 't', mode: 'structure' }
                ]
            },
            result: null
        }));
        await fx.pointAt('chat-1', ['orders', 'far']);
        const orders = textOf(await read('chat-1', { sourceId: 'orders' }));
        expect(orders).toContain('connection: Shop (shop-1, mysql, read)');
        expect(orders).toContain('filter: total > 10');
        expect(orders).toContain('database_query {"connection":"shop-1","schema":"shop","sql":"SELECT * FROM `orders` WHERE total > 10 LIMIT 50"}');
        expect(textOf(await read('chat-1', { sourceId: 'far' }))).toContain('connection: elsewhere-1 (not on this machine)');
    });

    test('an image is drawn through the preview into the chat, and only a chat has a folder for it', async () => {
        await fx.pointAt('chat-1', ['sketch-1']);
        await fx.pointAt('term-1', ['sketch-1']);
        expect(textOf(await read('term-1', { sourceId: 'sketch-1', form: 'image' }))).toBe('failed visual-needs-chat');
        const previews: { chatId: string; width: number; html: string }[] = [];
        const drawing: AgentHost = {
            ...fx.host(),
            visuals: {
                enabled: () => false,
                publish: () => Promise.reject(new Error('nothing is shown')),
                list: async () => [],
                remove: async () => [],
                preview: async (chatId, input) => {
                    previews.push({ chatId, width: input.width, html: input.html });
                    return { path: '/home/chats/chat-1.visuals/preview-1.png', width: input.width, height: 120, shotHeight: 120, console: [], omitted: 0 };
                }
            }
        };
        const text = textOf(await read('chat-1', { sourceId: 'sketch-1', form: 'image' }, drawing));
        expect(text.split('\n').slice(1, 2)).toEqual(['/home/chats/chat-1.visuals/preview-1.png']);
        expect(previews[0]).toMatchObject({ chatId: 'chat-1', width: 240 });
        expect(previews[0]!.html).toContain('<svg');
        expect(textOf(await read('chat-1', { sourceId: 'sketch-1', form: 'image' }))).toBe('failed preview-unavailable');
    });
});

test('a tab in a linked title adds no column', async () => {
    const host: AgentHost = {
        ...fx.host(),
        context: {
            ...fx.host().context!,
            list: () => [{ id: 'note-1', kind: 'text', title: 'Plan\twith a tab' }],
            answer: () => Promise.reject(new ContextRefusal('unknown-source', 'gone is not linked to this session'))
        }
    };

    expect((await fx.invoke('context_list', {}, 'chat', host)).lines).toEqual(['note-1\ttext\tPlan with a tab\t-\t-']);
    expect((await fx.invoke('context_read', { id: 'gone' }, 'chat', host)).lines).toContain('note-1\ttext\tPlan with a tab');
});

describe('reaching another open project', () => {
    let other: string;
    let otherId: string;
    let reachOn: boolean;

    beforeEach(async () => {
        reachOn = true;
        other = join(fx.root, 'other');
        await mkdir(other);
        const opened = await fx.store.openProject({ folder: other });
        otherId = opened.summary.projectId;
        await fx.store.save(otherId, opened.document.rev, {
            name: 'other',
            color: '#654321',
            views: [
                {
                    kind: 'canvas',
                    id: 'work',
                    name: 'Work',
                    nodes: [{ id: 'note-b', kind: 'note', title: 'Their plan', x: 0, y: 0, w: 320, h: 240, body: 'ship it' }],
                    texts: [],
                    edges: [],
                    layouts: []
                },
                { kind: 'chat', id: 'chat-b', name: 'Their chat', node: {} }
            ]
        });
        fx.store.hold('client-1', otherId);
        fx.store.letGo('client-1', otherId);
    });

    function reaching(): AgentHost {
        return {
            ...fx.host(),
            reach: projectReach(fx.store, () => reachOn)
        };
    }

    test('read project reads any node of the other project without a line, and nothing outside it', async () => {
        const reader: AgentHost = {
            ...reaching(),
            context: {
                ...fx.host().context!,
                answerSource: async (_target, source, _tail, _subagent, project) => ({ text: `${source.id} in ${project}` })
            }
        };
        const reached = await reachedPlace(reader, 'term-1', otherId);
        const call = serverActionCall(reader, reached, 'term-1', false, undefined, fx.store.locate('term-1')!);
        const read = (sourceId: string, viewId: string | null = null) =>
            serverActions.execute('context.read', { sourceId, tail: null, subagent: null, viewId, form: null }, call);
        expect(await read('note-b')).toMatchObject({ status: 'completed', output: { text: `note-b in ${otherId}` } });
        expect(await read('chat-b')).toMatchObject({ status: 'completed', output: { text: `chat-b in ${otherId}` } });
        expect(await read('note-1')).toMatchObject({ status: 'failed', error: { code: 'unknown-source' } });
        expect(await read('note-b', 'work')).toMatchObject({ status: 'failed', error: { code: 'bad-arguments' } });
    });
});

describe('a source too long for one answer', () => {
    // Two bytes a character, so a limit on characters alone would let twice the bytes through.
    const body = Array.from({ length: 1500 }, (_line, index) => `${index} ${'é'.repeat(30)}`).join('\n');

    beforeEach(async () => {
        await fx.store.mutate(fx.projectId, (current) => ({
            content: {
                ...current,
                views: current.views.map((view) =>
                    view.kind === 'canvas' ? { ...view, nodes: view.nodes.map((node) => (node.id === 'note-1' ? { ...node, body } : node)) } : view
                )
            },
            result: null
        }));
    });

    async function part(input: Record<string, unknown>, text?: string): Promise<string> {
        const answer = async (_target: string, source: { text?: string }, tail: number | null) => ({
            text: (text ?? source.text!)
                .split('\n')
                .slice(tail === null ? 0 : -tail)
                .join('\n')
        });
        const host: AgentHost = { ...fx.host(), context: { ...fx.host().context!, answerSource: answer } };

        return (await fx.invoke('context_read', { id: 'note-1', view: 'main', ...input }, 'chat', host)).lines.join('\n');
    }

    test('comes in parts that say what is left and together are the whole', async () => {
        const parts: string[] = [];
        let from: number | undefined = undefined;

        do {
            const answer: string = await part(from === undefined ? {} : { from });
            expect(Buffer.byteLength(answer)).toBeLessThanOrEqual(30_300);
            const note = answer.slice(answer.lastIndexOf('\nnote\t') + 1);
            expect(note).toContain(`of ${body.length}`);
            parts.push(answer.slice(0, answer.lastIndexOf('\nnote\t')));
            const next = /with from (\d+)/.exec(note)?.[1];
            from = next === undefined ? undefined : Number(next);
        } while (from !== undefined);

        expect(parts.length).toBeGreaterThan(2);
        expect(parts.join('')).toBe(body);
    });

    test('a tail too long for one answer ends on the last line, and its note reads the rest of that tail', async () => {
        const wanted = body.split('\n').slice(-900).join('\n');
        const last = await part({ tail: 900 });
        const [, start, total] = /note\tCharacters (\d+) to \d+ of (\d+); context_read with from 0 and tail 900 reads what comes before; the end$/.exec(last)!;
        expect(Number(total)).toBe(wanted.length);
        expect(last.slice(0, last.lastIndexOf('\nnote\t'))).toBe(wanted.slice(Number(start)));
        expect(wanted[Number(start) - 1]).toBe('\n');
        expect(Buffer.byteLength(last)).toBeLessThanOrEqual(30_300);

        const first = await part({ tail: 900, from: 0 });
        const next = Number(/with from (\d+) and tail 900 reads on$/.exec(first)![1]);
        const second = await part({ tail: 900, from: next });
        expect(first.slice(0, first.lastIndexOf('\nnote\t')) + second.slice(0, second.lastIndexOf('\nnote\t'))).toBe(wanted);
    });

    test('a last part of one long line never starts inside a character', async () => {
        const line = `a${'😀'.repeat(20_000)}`;
        const answer = await part({ tail: 1 }, line);
        const text = answer.slice(0, answer.lastIndexOf('\nnote\t'));
        expect(text.length).toBeGreaterThan(0);
        expect(text.replaceAll('😀', '')).toBe('');
    });

    test('the note repeats what else the next call has to ask for', async () => {
        expect(await part({ subagent: 'toolu_1' })).toMatch(/with from \d+ and subagent toolu_1 reads on and tail reads the end$/);
    });

    test('a drawing in parts names the revision each part is of', async () => {
        const add = Array.from({ length: 200 }, (_item, index) => ({ kind: 'note', x: index, y: 2, w: 3, h: 4, text: `Note ${index}`, fillColor: 'yellow' }));
        await fx.pointAt('chat-1', ['sketch-1']);
        await fx.invoke('view_drawing', { view_id: 'sketch-1', revision: '0', edit: JSON.stringify({ add }) }, 'chat');
        const answer = (await fx.invoke('context_read', { id: 'sketch-1', form: 'elements' }, 'chat')).lines.join('\n');
        const revision = /"revision": (\d+)/.exec(answer)![1];
        expect(answer.split('\n').at(-1)).toContain(`; revision ${revision}; `);
        expect(answer).toMatch(/with from \d+ and form elements reads on/);
    });

    test('keeps a short read as it is and refuses a position past the end', async () => {
        expect(await part({ tail: 1 })).toBe(body.split('\n').at(-1)!);
        expect(await part({ from: body.length })).toStartWith('refused\tbad-arguments\t');
    });
});
