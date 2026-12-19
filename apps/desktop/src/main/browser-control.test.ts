import { afterEach, beforeEach, expect, jest, setSystemTime, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { BrowserControlFromDesktop } from '@ruimte/desktop-bridge/browser-control';
import { installBrowserControl } from './browser-control';
import type { DesktopIpc } from './ipc';

const NOW = 1_800_000_000_000;

beforeEach(() => {
    jest.useFakeTimers();
    setSystemTime(NOW);
});

afterEach(() => {
    jest.useRealTimers();
    setSystemTime();
});

class FakeDebugger extends EventEmitter {
    attached = false;
    failDetach = false;
    calls: [string, unknown][] = [];
    answer = async (_method: string): Promise<unknown> => ({});

    isAttached(): boolean {
        return this.attached;
    }

    attach(): void {
        this.attached = true;
    }

    detach(): void {
        if (this.failDetach) {
            throw new Error('Detach failed');
        }
        this.attached = false;
    }

    sendCommand(method: string, params: unknown): Promise<unknown> {
        this.calls.push([method, params]);
        return this.answer(method);
    }
}

class FakeContents extends EventEmitter {
    readonly debugger = new FakeDebugger();
    readonly sent: BrowserControlFromDesktop[] = [];
    text = '';
    url = 'https://example.test/';
    destroyed = false;
    backgroundThrottling = true;
    mainFrame = { framesInSubtree: [{ url: this.url }] };

    isDestroyed(): boolean {
        return this.destroyed;
    }

    isDevToolsOpened(): boolean {
        return false;
    }

    isLoadingMainFrame(): boolean {
        return false;
    }

    getURL(): string {
        return this.url;
    }

    async insertText(text: string): Promise<void> {
        this.text += text;
    }

    send(_channel: string, message: BrowserControlFromDesktop): void {
        this.sent.push(message);
    }
}

const binding = { version: 1, target: { projectId: 'project', kind: 'node', id: 'target' }, pageId: 'page', generation: 'current', route: 'local' } as const;

function setup() {
    type Call = (event: { sender: FakeContents; senderFrame: unknown }, value: unknown) => unknown;
    const channels = new Map<string, Call>();
    const ipc = {
        handle: (name: string, handler: Call) => channels.set(name, handler),
        on: (name: string, handler: Call) => channels.set(name, handler)
    };
    const host = new FakeContents();
    const guest = new FakeContents();
    const other = new FakeContents();
    const route = { webContentsId: 7, endpointId: 'local', localMachineId: 'owner' };
    const shell = installBrowserControl(ipc as unknown as DesktopIpc, {
        reservedPort: 4210,
        isInspecting: () => false,
        routeFor: (sender, candidate) => (sender === (host as unknown) && candidate === (guest as unknown) ? route : undefined),
        guestFromId: (id) => (id === 7 ? guest : id === 8 ? other : undefined) as Electron.WebContents | undefined
    });

    function call(name: string, value: unknown, sender = host, senderFrame: unknown = sender.mainFrame): unknown {
        return channels.get('browser-control:' + name)!({ sender, senderFrame }, value);
    }

    const attachment = { binding, seq: 1, reservedPorts: [4210], webContentsId: 7 };
    return { shell, host, guest, other, call, attachment };
}

async function settle(): Promise<void> {
    for (let count = 0; count < 10; count++) {
        await Promise.resolve();
    }
}

function command(seq: number, method: string, params: object = {}, deadline = NOW + 5000) {
    return { kind: 'command', message: { binding, seq, requestId: 'request-' + seq, deadline, method, params } };
}

test('only the registered local guest of the top frame attaches, on an allowed loaded document', async () => {
    const { call, attachment, guest, host, other } = setup();
    expect(await call('attach', attachment, host, {})).toBe(false);
    expect(await call('attach', attachment, other)).toBe(false);
    expect(await call('attach', { ...attachment, webContentsId: 8 })).toBe(false);
    expect(await call('attach', { ...attachment, reservedPorts: [9000] })).toBe(false);
    expect(await call('attach', { ...attachment, binding: { ...binding, route: 'remote' } })).toBe(false);
    guest.url = 'https://example.test:4210/';
    expect(await call('attach', attachment)).toBe(false);
    guest.url = 'https://example.test/';
    guest.mainFrame.framesInSubtree.push({ url: 'file:///local' });
    expect(await call('attach', attachment)).toBe(false);
    expect(guest.debugger.calls).toEqual([]);
    expect(guest.backgroundThrottling).toBe(true);
    guest.mainFrame.framesInSubtree.pop();
    expect(await call('attach', attachment)).toBe(true);
    expect(guest.debugger.calls).toEqual([['Page.setInterceptFileChooserDialog', { enabled: true, cancel: true }]]);
    expect(await call('attach', attachment)).toBe(false);
    expect(call('stop', binding)).toBe(true);
    expect(await call('attach', attachment)).toBe(false);
});

test('native input touches one guest and replies and filtered events go to its owner', async () => {
    const { call, attachment, guest, host, other } = setup();
    expect(await call('attach', attachment)).toBe(true);
    try {
        call('send', command(2, 'Input.insertText', { text: 'sample' }), other);
        call('send', command(2, 'Input.insertText', { text: 'sample' }));
        await settle();
        call('send', command(2, 'Input.insertText', { text: 'replay' }));
        call('send', {
            ...command(3, 'Input.insertText', { text: 'stale' }),
            message: { ...command(3, 'Input.insertText').message, binding: { ...binding, generation: 'old' } }
        });
        guest.debugger.emit('message', {}, 'Page.domContentEventFired', { timestamp: 100 }, 'other-target');
        guest.debugger.emit('message', {}, 'Page.domContentEventFired', { timestamp: 100 }, '');
        expect(guest.text).toBe('sample');
        expect(other.text).toBe('');
        expect(other.sent).toEqual([]);
        expect(host.sent).toEqual([
            { kind: 'reply', message: { binding, seq: 2, requestId: 'request-2', result: {} } },
            { kind: 'event', message: { binding, seq: 1, method: 'Page.domContentEventFired', params: { timestamp: 100 } } }
        ]);
    } finally {
        call('stop', binding);
    }
});

test('a port refresh closes a binding whose currently loaded address became reserved', async () => {
    const { call, attachment, guest, host } = setup();
    guest.url = 'https://example.test:4443/';
    expect(await call('attach', attachment)).toBe(true);
    expect(call('update-ports', { binding, seq: 2, reservedPorts: [4210, 4443] })).toBe(false);
    expect(guest.debugger.isAttached()).toBe(false);
    expect(guest.debugger.listenerCount('message')).toBe(0);
    expect(host.sent).toEqual([{ kind: 'close', message: { binding, seq: 2 } }]);
    expect(call('stop', binding)).toBe(true);
});

test('a queued command past its deadline closes without calling the guest', async () => {
    const { call, attachment, guest, host } = setup();
    expect(await call('attach', attachment)).toBe(true);
    call('send', command(2, 'Input.insertText', { text: 'expired' }, NOW + 100));
    setSystemTime(NOW + 100);
    await settle();
    expect(guest.text).toBe('');
    expect(guest.debugger.isAttached()).toBe(false);
    expect(host.sent).toEqual([{ kind: 'close', message: { binding, seq: 2 } }]);
});

test('Inspect detaches immediately and suppresses a late result', async () => {
    const { call, attachment, guest, host, shell } = setup();
    expect(await call('attach', attachment)).toBe(true);
    const answer = Promise.withResolvers<unknown>();
    guest.debugger.answer = () => answer.promise;
    call('send', command(2, 'Page.enable'));
    await settle();
    expect(guest.debugger.calls.at(-1)?.[0]).toBe('Page.enable');
    shell.closeGuest(guest as unknown as Electron.WebContents);
    expect(guest.debugger.isAttached()).toBe(false);
    expect(guest.debugger.listenerCount('detach')).toBe(0);
    expect(host.listenerCount('did-start-navigation')).toBe(0);
    answer.resolve({});
    await settle();
    expect(host.sent).toEqual([{ kind: 'close', message: { binding, seq: 2 } }]);
});

test('a destroyed guest releases the control and a failed detach cannot acknowledge cleanup', async () => {
    const first = setup();
    expect(await first.call('attach', first.attachment)).toBe(true);
    first.guest.destroyed = true;
    first.guest.emit('destroyed');
    expect(first.guest.debugger.listenerCount('message')).toBe(0);
    expect(first.call('stop', binding)).toBe(true);

    const second = setup();
    expect(await second.call('attach', second.attachment)).toBe(true);
    second.guest.debugger.failDetach = true;
    expect(second.call('stop', binding)).toBe(false);
    expect(second.shell.policy(second.guest as unknown as Electron.WebContents)).toEqual({ reserved: undefined });
    expect(second.host.sent).toEqual([{ kind: 'close', message: { binding, seq: 1 } }]);
    const next = { ...second.attachment, binding: { ...binding, generation: 'other' } };
    expect(await second.call('attach', next)).toBe(false);
    expect(second.call('stop', binding)).toBe(false);
    second.guest.debugger.attached = false;
    expect(second.call('stop', { ...binding, pageId: 'wrong-page' })).toBe(false);
    expect(second.call('stop', binding)).toBe(true);
    expect(await second.call('attach', next)).toBe(true);
    second.guest.debugger.failDetach = false;
    expect(second.call('stop', next.binding)).toBe(true);
});

test('the native lease expires even when the owner stops sending messages', async () => {
    const { call, attachment, guest, host, other } = setup();
    expect(await call('attach', attachment)).toBe(true);
    expect(guest.backgroundThrottling).toBe(false);
    expect(host.backgroundThrottling).toBe(true);
    expect(other.backgroundThrottling).toBe(true);
    jest.advanceTimersByTime(6000);
    expect(guest.debugger.isAttached()).toBe(false);
    expect(guest.backgroundThrottling).toBe(true);
    expect(call('stop', binding)).toBe(true);
});

test('stopping preserves a guest that already had background throttling disabled', async () => {
    const { call, attachment, guest } = setup();
    guest.backgroundThrottling = false;
    expect(await call('attach', attachment)).toBe(true);
    expect(call('stop', binding)).toBe(true);
    expect(guest.backgroundThrottling).toBe(false);
});
