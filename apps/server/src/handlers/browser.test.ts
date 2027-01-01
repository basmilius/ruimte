import { describe, expect, test } from 'bun:test';
import type { BrowserManager } from '../browser/manager.ts';
import { BrowserPages } from '../browser/pages.ts';
import { Dispatcher } from '../dispatcher.ts';
import { browserArea } from './browser.ts';
import { askOnce } from './test-helpers.ts';

const CLIENT = { id: 'client-1' };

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
        browserArea({ browsers, pages: new BrowserPages(), streamingAllowed: () => allowed }).handlers?.(dispatcher);
        const open = () => askOnce(dispatcher, CLIENT, 'browser.open', { browserId: 'view-1', url: 'https://example.com', width: 800, height: 600 });

        expect(await open()).toMatchObject({ ok: false, error: { code: 'streaming-disabled' } });
        expect(opened).toBe(0);

        allowed = true;
        expect(await open()).toMatchObject({ ok: true, result: { streamId: 'browser:view-1' } });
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
        browserArea({ browsers, pages: new BrowserPages(), streamingAllowed: () => false }).handlers?.(dispatcher);

        for (const [type, payload] of [
            ['browser.navigate', { browserId: 'view-1', url: 'https://example.com' }],
            ['browser.command', { browserId: 'view-1', command: 'reload' }],
            ['browser.resize', { browserId: 'view-1', width: 800, height: 600 }],
            ['browser.input', { browserId: 'view-1', input: { kind: 'text', text: 'hello' } }]
        ] as const) {
            expect(await askOnce(dispatcher, CLIENT, type, payload)).toEqual({
                id: 'request',
                ok: false,
                error: { code: 'streaming-disabled', message: 'Browser and device streaming is disabled on this machine' }
            });
        }

        expect(calls).toEqual([]);
    });
});
