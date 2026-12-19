import { describe, expect, test } from 'bun:test';
import type { BrowserControlTarget, ServerFrame } from '@ruimte/contracts';
import { BrowserControl } from '../browser/control.ts';
import type { BrowserManager } from '../browser/manager.ts';
import { BrowserPages } from '../browser/pages.ts';
import { Dispatcher } from '../dispatcher.ts';
import type { ClientConnection } from '../wire.ts';
import { browserArea } from './browser.ts';

const target: BrowserControlTarget = { projectId: 'project', kind: 'view', id: 'view-1' };

function controls(): BrowserControl {
    return new BrowserControl(
        {
            holds: (_clientId, projectId) => projectId === target.projectId,
            location: (candidate) =>
                candidate.projectId === target.projectId && candidate.kind === target.kind && candidate.id === target.id ? 'private' : null,
            owner: async () => 'local',
            ownsSession: async () => false
        },
        { load: async () => [], replace: async () => {} },
        []
    );
}

const openRequest = JSON.stringify({
    id: 'open',
    type: 'browser.open',
    payload: { browserId: 'view-1', url: 'https://example.com', width: 800, height: 600 }
});

describe('browser handlers', () => {
    test('the machine policy refuses opening a stream before a browser is created', async () => {
        let allowed = false;
        let opened = 0;
        const browsers = {
            async open() {
                opened += 1;
                return {
                    browserId: 'view-1',
                    url: 'https://example.com',
                    title: 'Example',
                    loading: false,
                    canGoBack: false,
                    canGoForward: false,
                    error: null,
                    streamId: 'browser:view-1'
                };
            }
        } as unknown as BrowserManager;
        const dispatcher = new Dispatcher();
        browserArea({ browsers, pages: new BrowserPages(), control: controls(), streamingAllowed: () => allowed }).handlers?.(dispatcher);
        const frames: ServerFrame[] = [];
        const client: ClientConnection = { id: 'client-1', send: (frame) => frames.push(frame) };

        await dispatcher.handle(client, openRequest);
        expect(frames.at(-1)).toMatchObject({ ok: false, error: { code: 'streaming-disabled' } });
        expect(opened).toBe(0);

        allowed = true;
        await dispatcher.handle(client, openRequest);
        expect(frames.at(-1)).toMatchObject({ ok: true, result: { streamId: 'browser:view-1' } });
        expect(opened).toBe(1);
    });

    test('the machine policy refuses driving a page that was already open', async () => {
        const calls: string[] = [];
        const browsers = {
            navigate(...args: unknown[]) {
                calls.push('navigate');
                return Promise.resolve(args);
            },
            command() {
                calls.push('command');
                return Promise.resolve({});
            },
            resize() {
                calls.push('resize');
                return Promise.resolve();
            },
            input() {
                calls.push('input');
                return Promise.resolve();
            }
        } as unknown as BrowserManager;
        const dispatcher = new Dispatcher();
        browserArea({ browsers, pages: new BrowserPages(), control: controls(), streamingAllowed: () => false }).handlers?.(dispatcher);
        const frames: ServerFrame[] = [];
        const client: ClientConnection = { id: 'client-1', send: (frame) => frames.push(frame) };

        const requests = [
            { id: 'navigate', type: 'browser.navigate', payload: { browserId: 'view-1', url: 'https://example.com' } },
            { id: 'command', type: 'browser.command', payload: { browserId: 'view-1', command: 'reload' } },
            { id: 'resize', type: 'browser.resize', payload: { browserId: 'view-1', width: 800, height: 600 } },
            { id: 'input', type: 'browser.input', payload: { browserId: 'view-1', input: { kind: 'text', text: 'hello' } } }
        ];
        for (const request of requests) {
            await dispatcher.handle(client, JSON.stringify(request));
        }

        expect(frames.map((frame) => frame)).toEqual(
            requests.map((request) => ({
                id: request.id,
                ok: false,
                error: { code: 'streaming-disabled', message: 'Browser and device streaming is disabled on this machine' }
            }))
        );
        expect(calls).toEqual([]);
    });

    test('validates control messages on the wire and binds only the verified desktop connection', async () => {
        const dispatcher = new Dispatcher();
        const control = controls();
        const pages = new BrowserPages();
        browserArea({ browsers: {} as BrowserManager, pages, control, streamingAllowed: () => false }).handlers?.(dispatcher);
        const frames: ServerFrame[] = [];
        const desktop: ClientConnection = {
            id: 'desktop',
            access: { sessionId: null, reachability: 'loopback', desktop: true },
            send: (frame) => frames.push(frame)
        };
        const disconnect = control.connect(desktop, () => {});
        const unverified: ClientConnection = { ...desktop, id: 'unverified', access: { sessionId: null, reachability: 'loopback' } };
        const state = { browserId: target.id, url: 'https://example.com', title: '', loading: false, canGoBack: false, canGoForward: false, error: null };
        const registration = { version: 1, target, pageId: 'guest', route: 'local', partition: 'persist:ruimte' };
        const enabled = { version: 1, target, enabled: true, expectedGeneration: null, pageId: 'guest', route: 'local' };

        async function request(client: ClientConnection, type: string, payload: unknown): Promise<ServerFrame | undefined> {
            await dispatcher.handle(client, JSON.stringify({ id: type, type, payload }));
            return frames.at(-1);
        }

        expect(await request(desktop, 'browser.hold', { state, control: { ...registration, version: 2 } })).toMatchObject({
            ok: false,
            error: { code: 'bad-request' }
        });
        expect(await request(unverified, 'browser.hold', { state, control: registration })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(pages.state(target.id)).toBeNull();
        expect(await request(unverified, 'browser.controlSet', enabled)).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(await request(desktop, 'browser.hold', { state, control: registration })).toMatchObject({ ok: true });
        expect(await request(desktop, 'browser.controlSet', enabled)).toMatchObject({ ok: true, result: { targets: [{ status: 'enabled' }] } });
        const active = (await control.recipient(target))!;
        expect(await request(desktop, 'browser.controlState', { version: 1, projectId: target.projectId })).toMatchObject({
            ok: true,
            result: { targets: [{ status: 'enabled', generation: active.binding.generation }] }
        });
        expect(await request(desktop, 'browser.controlEvent', { binding: active.binding, seq: 1, method: 'Page.loadEventFired', params: {} })).toMatchObject({
            ok: false,
            error: { code: 'forbidden' }
        });
        expect(await request(desktop, 'browser.release', { browserId: target.id })).toMatchObject({ ok: true });
        disconnect();
        expect(await control.recipient(target)).toBeNull();
    });
});
