import { describe, expect, jest, mock, test } from 'bun:test';
import type { BrowserControlBinding, BrowserControlHold } from '@ruimte/contracts';
import type { BrowserControlFromDesktop } from '@ruimte/desktop-bridge/browser-control';
import { FakeMachine } from '../../testing/fake-machine';
import { relayPageControl } from './page-control-transport';

const identity: BrowserControlHold = {
    version: 1,
    target: { projectId: 'project', kind: 'node', id: 'node' },
    pageId: 'page',
    route: 'local',
    partition: 'persist:ruimte'
};
const binding: BrowserControlBinding = {
    version: 1,
    target: identity.target,
    pageId: identity.pageId,
    route: identity.route,
    generation: 'generation'
};
const command = { binding, seq: 3, deadline: 9_000, requestId: 'request', method: 'Page.enable', params: {} };

async function flush(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function fixture(attach = Promise.resolve(true), stop = async (): Promise<boolean> => true) {
    const link = new FakeMachine();
    let desktopListener: ((event: BrowserControlFromDesktop) => void) | undefined;
    const unsubscribe = mock(() => {});
    const bridge: Parameters<typeof relayPageControl>[1] = {
        attachBrowserControl: mock(() => attach),
        updateBrowserControlPorts: mock(async () => true),
        stopBrowserControl: mock(stop),
        sendBrowserControl: mock(() => true),
        onBrowserControl: (_binding, listener) => {
            desktopListener = listener;
            return unsubscribe;
        }
    };
    const page = relayPageControl(link, bridge, { identity, webContentsId: 7, current: () => true });
    link.emit('browser.controlChanged', { version: 1, generation: binding.generation, target: binding.target, enabled: true, status: 'enabled' });
    return { link, bridge, page, unsubscribe, desktop: (event: BrowserControlFromDesktop) => desktopListener?.(event) };
}

describe('page control transport', () => {
    test('routes only the selected binding, applies current ports and acknowledges stop after removing its listener', async () => {
        jest.setSystemTime(1_000);
        try {
            const { link, bridge, page, unsubscribe, desktop } = fixture();
            const other = { ...binding, pageId: 'another-page' };
            link.emit('browser.controlPorts', { binding: other, seq: 1, reservedPorts: [4210] });
            expect(bridge.attachBrowserControl).not.toHaveBeenCalled();
            link.emit('browser.controlPorts', { binding, seq: 1, reservedPorts: [4210] });
            link.emit('browser.controlPorts', { binding, seq: 2, reservedPorts: [4210, 4317] });
            link.emit('browser.controlCommand', command);
            await flush();
            expect(bridge.attachBrowserControl).toHaveBeenCalledWith({ binding, seq: 1, reservedPorts: [4210], webContentsId: 7 });
            expect(bridge.updateBrowserControlPorts).toHaveBeenCalledWith({ binding, seq: 2, reservedPorts: [4210, 4317] });
            expect(bridge.sendBrowserControl).toHaveBeenCalledWith({ kind: 'command', message: command });
            const reply = { binding, seq: command.seq, requestId: command.requestId, result: {} };
            desktop({ kind: 'reply', message: reply });
            expect(link.requests('browser.controlReply')).toEqual([reply]);

            page.stop();
            expect(unsubscribe).toHaveBeenCalledTimes(1);
            link.emit('browser.controlClose', { binding, seq: 0 });
            link.emit('browser.controlCommand', { ...command, seq: 4 });
            desktop({ kind: 'reply', message: reply });
            await flush();
            expect(bridge.sendBrowserControl).toHaveBeenCalledTimes(1);
            expect(link.requests('browser.controlReply')).toEqual([reply]);
            expect(link.requests('browser.controlClosed')).toEqual([{ binding, seq: 0 }]);
            page.dispose();
        } finally {
            jest.setSystemTime();
        }
    });

    test('drops queued commands on connection loss and stops a late desktop attachment', async () => {
        jest.setSystemTime(1_000);
        try {
            const attach = Promise.withResolvers<boolean>();
            const { link, bridge, unsubscribe, desktop } = fixture(attach.promise);
            link.emit('browser.controlPorts', { binding, seq: 2, reservedPorts: [4210] });
            link.emit('browser.controlCommand', command);
            link.drop();
            expect(unsubscribe).toHaveBeenCalledTimes(1);
            expect(bridge.stopBrowserControl).toHaveBeenCalledTimes(1);
            link.reopen();
            attach.resolve(true);
            await flush();
            expect(bridge.stopBrowserControl).toHaveBeenCalledTimes(2);
            expect(bridge.sendBrowserControl).not.toHaveBeenCalled();
            desktop({ kind: 'event', message: { binding, seq: 1, method: 'Page.loadEventFired', params: {} } });
            expect(link.requests('browser.controlEvent')).toEqual([]);
        } finally {
            jest.setSystemTime();
        }
    });

    test('reports failed cleanup after removing the listener and only acknowledges verified recovery', async () => {
        jest.setSystemTime(1_000);
        try {
            let detached = false;
            const { link, bridge, page, desktop, unsubscribe } = fixture(Promise.resolve(true), async () => {
                if (!detached) {
                    desktop({ kind: 'close', message: { binding, seq: 1 } });
                }
                return detached;
            });
            const ports = { binding, seq: 1, reservedPorts: [4210] };
            const close = { binding, seq: 0 };
            link.emit('browser.controlPorts', ports);
            await flush();
            expect(page.allows('control:generation:9000:nonce')).toBe(true);

            link.emit('browser.controlClose', close);
            expect(unsubscribe).toHaveBeenCalledTimes(1);
            expect(page.allows('control:generation:9000:nonce')).toBe(false);
            link.emit('browser.controlCommand', command);
            await flush();
            expect(bridge.sendBrowserControl).not.toHaveBeenCalled();
            expect(link.requests('browser.controlClose')).toEqual([close]);
            expect(link.requests('browser.controlClosed')).toEqual([]);

            const next = { ...binding, generation: 'next' };
            link.emit('browser.controlChanged', { version: 1, generation: next.generation, target: binding.target, enabled: true, status: 'enabled' });
            link.emit('browser.controlPorts', { ...ports, binding: next });
            expect(bridge.attachBrowserControl).toHaveBeenCalledTimes(1);
            expect(page.allows('control:next:9000:nonce')).toBe(false);

            detached = true;
            link.emit('browser.controlClose', close);
            await flush();
            expect(link.requests('browser.controlClosed')).toEqual([close]);
            link.emit('browser.controlPorts', { ...ports, binding: next });
            expect(bridge.attachBrowserControl).toHaveBeenCalledTimes(2);
            page.dispose();
            await flush();
        } finally {
            jest.setSystemTime();
        }
    });
});
