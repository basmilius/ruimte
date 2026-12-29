import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { extensionActionCall, serverActionCall } from '../actions/context.ts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import { canvasSvg, renderCanvas } from '../context/context-canvas.ts';
import { ContextStore } from '../context/context-store.ts';
import { referenceNote } from '../projects/references.ts';
import { agentHostFixture, type CanvasFixture, madeId } from './agent-host-fixture-test-helpers.ts';
import { externalToolCall, toolAnswer } from './tool-test-helpers.ts';

let fx: CanvasFixture;
const marker = 'Private browser fingerprint';
const url = 'https://hidden.example/secret';

beforeEach(async () => {
    fx = await agentHostFixture();
});

afterEach(async () => {
    await fx.dispose();
});

async function savedPage(): Promise<string> {
    const id = await madeId(fx.invoke('node_new', { kind: 'browser', title: marker }));
    await fx.store.mutate(fx.projectId, (project) => ({
        content: {
            ...project,
            views: project.views.map((view) =>
                view.kind === 'canvas' ? { ...view, nodes: view.nodes.map((node) => (node.id === id ? { ...node, url } : node)) } : view
            )
        },
        result: undefined
    }));
    return id;
}

describe('browser tools', () => {
    test('self-created, linked and referenced pages default to denial without page calls or identifiable data', async () => {
        const id = await savedPage();
        expect((await fx.invoke('node_group', { nodes: id, label: 'Work' })).status).toBe(200);
        await fx.pointAt('chat-1', [id, 'main']);
        for (const [tool, input, caller] of [
            ['browser_state', { id }, 'term'],
            ['browser_state', { id: 'missing' }, 'term'],
            ['browser_go', { id, url: 'https://example.com/two' }, 'term'],
            ['browser_history', { id, action: 'reload' }, 'term'],
            ['browser_shot', { id }, 'term'],
            ['browser_state', { id, view: 'main' }, 'chat'],
            ['browser_state', { id }, 'chat']
        ] as const) {
            const answer = await fx.invoke(tool, input, caller);
            expect(answer.lines[0]).toStartWith('refused\tbrowser-control-required\t');
            expect(answer.lines.join(' ')).not.toContain(marker);
            expect(answer.lines.join(' ')).not.toContain(url);
        }
        expect((await fx.invoke('node_list', { view: 'main' })).lines.join(' ')).not.toContain(marker);
        const canvas = await fx.canvasOnDisk();
        for (const output of [renderCanvas(canvas), canvasSvg(canvas), referenceNote(fx.pointed['chat-1']!)]) {
            expect(output).toContain('Browser');
            expect(output).not.toContain(marker);
            expect(output).not.toContain(url);
        }
        expect(fx.driven).toEqual([]);
    });

    test('linked, referenced and arranged context shares the page mandate', async () => {
        const id = await savedPage();
        const consoleMessage = 'Private browser console warning';
        await fx.pointAt('chat-1', [id]);
        const host = fx.host();
        const context = new ContextStore({
            sources: (caller) => fx.store.index.sourcesFor(caller),
            referenced: (caller) => fx.pointed[caller] ?? [],
            opened: () => null,
            drawingElements: async () => null,
            diagramDocument: async () => null,
            extensionNode: async () => null,
            artifactReport: async () => null,
            routineReport: async () => null,
            terminalText: async () => null,
            chat: () => null,
            devices: async () => [],
            chatPlans: async () => [],
            subagentItems: async () => [],
            canvasOf: () => null,
            now: () => 0,
            browserPage: async (caller, browserId, projectId) => {
                const outcome = await host.browsers!.drive(caller, projectId, browserId, { kind: 'text' });
                return {
                    url: outcome.state?.url ?? '',
                    text: outcome.text ?? null,
                    pageErrors: { since: 1, errors: 0, warnings: 1, entries: [{ level: 'warning', text: consoleMessage, count: 1, at: 2 }] }
                };
            }
        });
        const reads = [
            () => fx.invoke('context_read', { id }, 'term', { ...host, context }),
            () => fx.invoke('context_read', { id }, 'chat', { ...host, context }),
            () => fx.invoke('context_read', { id, view: 'main' }, 'chat', { ...host, context })
        ];
        for (const read of reads) {
            const answer = await read();
            expect(answer.status).toBe(422);
            expect(answer.lines.join(' ')).not.toContain(url);
            expect(answer.lines.join(' ')).not.toContain(marker);
            expect(answer.lines.join(' ')).not.toContain(consoleMessage);
        }
        expect(fx.driven).toEqual([]);
        fx.knobs.approvedBrowser = id;
        for (const read of reads) {
            const answer = await read();
            expect(answer).toMatchObject({ status: 200 });
            expect(answer.lines.join(' ')).toContain('https://example.com/two');
            expect(answer.lines.join(' ')).toContain(consoleMessage);
        }
        expect(fx.driven).toEqual(Array.from({ length: 3 }, () => ({ browserId: id, action: { kind: 'text' as const } })));
    });

    test('an addressed creation preview refuses before writing and a blank preview succeeds', async () => {
        const before = await fx.onDisk();
        const addressed = await fx.invoke('node_new', { json: JSON.stringify([{ kind: 'note' }, { kind: 'browser', url }]), dry_run: true });
        expect(addressed.lines[0]).toStartWith('refused\tbrowser-address-forbidden\t');
        expect(addressed.lines.join(' ')).not.toContain(url);
        expect((await fx.invoke('node_new', { kind: 'browser', dry_run: true })).status).toBe(200);
        expect((await fx.onDisk()).rev).toBe(before.rev);
        expect(fx.driven).toEqual([]);
    });

    test('an approved page is reachable across canvases and from a chat view without a line', async () => {
        const id = await madeId(fx.invoke('node_new', { kind: 'browser', view: 'board' }));
        fx.knobs.approvedBrowser = id;
        const read = await fx.invoke('browser_state', { id }, 'chat');
        expect(read.lines[1]).toBe(`page\t${id}\thttps://example.com/two\tTwo`);
        await fx.invoke('browser_go', { id, url: 'https://example.com/two' });
        await fx.invoke('browser_history', { id, action: 'reload', hard: true });
        await fx.invoke('browser_history', { id, action: 'back' });
        await fx.invoke('browser_history', { id, action: 'forward' });
        await fx.invoke('browser_history', { id, action: 'stop' });
        expect((await fx.invoke('browser_shot', { id })).lines).toEqual(['Screenshot of the approved browser page']);
        expect(fx.driven).toEqual(
            (
                [
                    { kind: 'state' },
                    { kind: 'go', url: 'https://example.com/two' },
                    { kind: 'reload', ignoreCache: true },
                    { kind: 'back' },
                    { kind: 'forward' },
                    { kind: 'stop' },
                    { kind: 'shot' }
                ] as const
            ).map((action) => ({ browserId: id, action }))
        );
        expect((await fx.nodeOnDisk(id))?.url).toBeUndefined();
        expect((await fx.invoke('browser_go', { id, url: 'ftp://example.com' })).lines[0]).toStartWith('refused\tbad-url\t');
    });

    test('console counts are visible with approval and stay hidden after revocation', async () => {
        const id = await savedPage();
        fx.knobs.approvedBrowser = id;
        fx.knobs.pageErrors = { since: 1, errors: 0, warnings: 0 };
        expect((await fx.invoke('browser_state', { id })).lines.at(-1)).toBe('console\terrors 0\twarnings 0');
        fx.knobs.pageErrors = { since: 1, errors: 3, warnings: 1 };
        expect((await fx.invoke('browser_state', { id })).lines.at(-1)).toBe(`console\terrors 3\twarnings 1\tcontext_read ${id} lists them`);
        fx.knobs.approvedBrowser = null;
        const denied = await fx.invoke('browser_state', { id });
        expect(denied.lines[0]).toStartWith('refused\tbrowser-control-required\t');
        expect(denied.lines.join(' ')).not.toContain('console');
        expect(fx.driven).toHaveLength(2);
    });

    test('a standalone browser view opens empty and has the same control mandate', async () => {
        const id = await madeId(fx.invoke('view_new', { kind: 'browser', name: marker }));
        const view = (await fx.onDisk()).views.find((candidate) => candidate.id === id);
        expect(view).toMatchObject({ kind: 'browser', url: '' });
        expect((await fx.invoke('view_list', {})).lines.join(' ')).not.toContain(marker);
        expect((await fx.invoke('view_open', { view_id: id })).lines[0]).toStartWith('refused\tbrowser-control-required\t');
        expect(fx.watching).toEqual([]);
        expect((await fx.invoke('browser_state', { id })).lines[0]).toStartWith('refused\tbrowser-control-required\t');
        expect(fx.driven).toEqual([]);
        fx.knobs.approvedBrowser = id;
        expect((await fx.invoke('browser_state', { id })).status).toBe(200);
    });

    test('external clients, extensions and crossed project calls cannot drive an approved page', async () => {
        const id = await savedPage();
        fx.knobs.approvedBrowser = id;
        const host = fx.host();
        const place = host.projects.locate('term-1')!;
        const input = { nodeId: id, viewId: null };
        const external = externalToolCall(host, place, 'supervised');
        expect((await toolAnswer('browser_state', { id }, external)).lines[0]).toStartWith('refused\tbrowser-control-required\t');
        expect((await toolAnswer('browser_shot', { id }, external)).lines[0]).toStartWith('refused\tbrowser-control-required\t');
        const extension = extensionActionCall(host, place, 'extension');
        const crossed = serverActionCall(host, place, 'term-1', false, undefined, { ...place, projectId: 'other' });
        for (const call of [extension, crossed]) {
            for (const action of ['browser.inspect', 'browser.screenshot'] as const) {
                expect(await serverActions.execute(action, input, call)).toMatchObject({
                    status: 'failed',
                    error: { code: 'browser-control-required' }
                });
            }
        }
        expect(fx.driven).toEqual([]);
    });
});
