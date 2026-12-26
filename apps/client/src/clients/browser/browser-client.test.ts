import { beforeEach, describe, expect, test } from 'bun:test';
import type { BrowserInfo } from '@ruimte/contracts';
import { endpointKey } from '@/state/keys';
import { FakeMachine } from '../../../testing/fake-machine';
import { turnOver } from '../../../testing/settle';
import { BrowserClient } from './browser-client';
import { initialStreamUrl, useBrowser } from './registry';

function info(browserId: string, url = 'https://example.com') {
    return {
        browserId,
        url,
        title: 'Example',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        error: null,
        favicon: null
    };
}

class BrowserMachine extends FakeMachine {
    /* Set to keep the next replies on the wire, the way a slow machine does. */
    hold = false;
    private readonly held: Array<() => void> = [];

    constructor() {
        super();
        const page = async ({ browserId, url }: { browserId: string; url?: string }): Promise<BrowserInfo> => {
            if (this.hold) {
                await new Promise<void>((resolve) => this.held.push(resolve));
            }

            return info(browserId, url);
        };

        this.answer('browser.open', page);
        this.answer('browser.navigate', page);
    }

    release(): void {
        this.hold = false;
        for (const resolve of this.held.splice(0)) {
            resolve();
        }
    }
}

beforeEach(() => useBrowser.setState({ byKey: {} }));

describe('BrowserClient', () => {
    test('restores the project URL when the previous remote page only reports about:blank', () => {
        expect(initialStreamUrl('https://tweakers.net', 'about:blank')).toBe('https://tweakers.net');
        expect(initialStreamUrl('https://tweakers.net', 'https://tweakers.net/nieuws')).toBe('https://tweakers.net/nieuws');
    });

    test('opens once for two mounts and detaches after the last one', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);

        await client.open('node-1', 'https://example.com', 800, 600);
        await client.open('node-1', 'https://example.com', 900, 700);
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open', 'browser.resize']);
        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.title).toBe('Example');

        await client.detach('node-1');
        expect(transport.sent.at(-1)?.type).toBe('browser.resize');
        await client.detach('node-1');
        expect(transport.sent.at(-1)?.type).toBe('browser.detach');
        client.dispose();
    });

    test('a page taken off the canvas while the socket comes back is detached once the reopen lands, and not written back', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        const key = endpointKey('machine-1', 'node-1');
        await client.open('node-1', 'https://example.com', 800, 600);

        transport.hold = true;
        transport.drop();
        transport.reopen();
        // The node leaves the canvas while the reopen still stands on the wire.
        await client.detach('node-1');
        useBrowser.setState({ byKey: {} });
        transport.release();
        await turnOver();

        expect(useBrowser.getState().byKey[key]).toBeUndefined();
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open', 'browser.open', 'browser.detach']);
        client.dispose();
    });

    test('a page taken off the canvas while it opens is detached once the open lands', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        transport.hold = true;
        const opened = client.open('node-1', 'https://example.com', 800, 600);
        await client.detach('node-1');
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open']);

        transport.release();
        await opened;
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open', 'browser.detach']);
        transport.drop();
        transport.reopen();
        await turnOver();
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open', 'browser.detach']);
        client.dispose();
    });

    test('a page that leaves and comes back while it opens stays attached', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        transport.hold = true;
        const first = client.open('node-1', 'https://example.com', 800, 600);
        await client.detach('node-1');
        const again = client.open('node-1', 'https://example.com', 800, 600);
        transport.release();
        await Promise.all([first, again]);
        expect(transport.sent.map((call) => call.type)).toEqual(['browser.open', 'browser.open']);
        client.dispose();
    });

    test('folds status events into the browser row', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        await client.open('node-1', 'https://example.com', 800, 600);
        transport.emit('browser.status', {
            ...info('node-1'),
            title: 'Changed',
            canGoBack: true
        });

        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]).toMatchObject({ title: 'Changed', canGoBack: true });

        transport.emit('browser.status', info('node-1', 'https://example.com/inside'));
        transport.drop();
        transport.reopen();
        await turnOver();
        expect(transport.sent.at(-1)).toEqual({
            type: 'browser.open',
            payload: {
                browserId: 'node-1',
                url: 'https://example.com/inside',
                width: 800,
                height: 600,
                deviceScaleFactor: 1
            }
        });
        client.dispose();
    });

    test('does not turn a restored page into a reconnecting blank page', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        await client.open('node-1', 'https://tweakers.net/', 800, 600);

        transport.emit('browser.status', info('node-1', 'about:blank'));
        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.url).toBe('https://tweakers.net/');
        client.dispose();
    });

    test('accepts about:blank when it was explicitly requested', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        await client.open('node-1', 'https://example.com', 800, 600);

        client.navigate('node-1', 'about:blank');
        await turnOver();

        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.url).toBe('about:blank');
        client.dispose();
    });

    test('uses the favicon proxied by the machine and lets a later page clear it', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        await client.open('node-1', 'https://example.com', 800, 600);

        transport.emit('browser.status', {
            ...info('node-1'),
            favicon: 'data:image/png;base64,AQID'
        });
        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.favicon).toBe('data:image/png;base64,AQID');

        transport.emit('browser.status', info('node-1'));
        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.favicon).toBeNull();

        transport.emit('browser.status', {
            ...info('node-1'),
            favicon: 'data:image/png;base64,AQID'
        });
        const { favicon: _favicon, ...legacyStatus } = info('node-1');
        transport.emit('browser.status', legacyStatus);
        expect(useBrowser.getState().byKey[endpointKey('machine-1', 'node-1')]?.favicon).toBe('data:image/png;base64,AQID');
        client.dispose();
    });

    test('delivers event frames for a direct browser and keeps that mode on reconnect', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        const frames: number[][] = [];
        const stop = client.onFrame('node-1', (frame) => frames.push([...frame.data]));

        await client.open('node-1', 'https://example.com', 800, 600, 'events', 2);
        transport.emit('browser.frame', {
            browserId: 'node-1',
            sequence: 1,
            width: 800,
            height: 600,
            data: 'AQID'
        });
        expect(frames).toEqual([[1, 2, 3]]);

        transport.drop();
        transport.reopen();
        await turnOver();
        expect(transport.sent.at(-1)).toEqual({
            type: 'browser.open',
            payload: {
                browserId: 'node-1',
                url: 'https://example.com',
                width: 800,
                height: 600,
                deviceScaleFactor: 2,
                stream: 'events'
            }
        });
        stop();
        client.dispose();
    });

    test('a page that was killed leaves no picture behind for one that comes back under its id', async () => {
        const transport = new BrowserMachine();
        const client = new BrowserClient('machine-1', transport);
        await client.open('node-1', 'https://example.com', 800, 600, 'events');
        transport.emit('browser.frame', { browserId: 'node-1', sequence: 1, width: 800, height: 600, data: 'AQID' });
        await client.kill('node-1');
        await client.detach('node-1');

        const frames: number[][] = [];
        client.onFrame('node-1', (frame) => frames.push([...frame.data]));
        expect(frames).toEqual([]);
        client.dispose();
    });
});
