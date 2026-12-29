import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { attachGuestDebugger } from './browser-control-debugger';

class FakeDebugger extends EventEmitter {
    attached = false;
    detachCount = 0;
    calls: unknown[][] = [];
    answer: Promise<unknown> = Promise.resolve({ result: 'ok' });
    attachError?: Error;

    attach(): void {
        if (this.attachError) {
            throw this.attachError;
        }
        this.attached = true;
    }

    detach(): void {
        this.detachCount++;
        this.attached = false;
        this.emit('detach', {}, 'Explicit detach');
    }

    isAttached(): boolean {
        return this.attached;
    }

    sendCommand(method: string, params?: object, sessionId?: string): Promise<unknown> {
        this.calls.push([method, params, sessionId]);
        return this.answer;
    }
}

class FakeGuest extends EventEmitter {
    readonly debugger = new FakeDebugger();
    destroyed = false;
    inspecting = false;

    isDestroyed(): boolean {
        return this.destroyed;
    }

    isDevToolsOpened(): boolean {
        return this.inspecting;
    }
}

function callbacks() {
    const messages: unknown[][] = [];
    const closed: string[] = [];
    return {
        messages,
        closed,
        isInspecting: () => false,
        onMessage: (...args: unknown[]) => messages.push(args),
        onClose: (reason: string) => closed.push(reason)
    };
}

describe('attachGuestDebugger', () => {
    test('forwards commands and events and only removes its own listeners on close', async () => {
        const guest = new FakeGuest();
        const other = new FakeGuest();
        other.debugger.attach();
        const unrelated = () => {};
        guest.on('destroyed', unrelated);
        guest.on('devtools-opened', unrelated);
        guest.debugger.on('message', unrelated);
        guest.debugger.on('detach', unrelated);

        const events = callbacks();
        const attachment = attachGuestDebugger(guest, events);
        expect(await attachment.sendCommand('Page.enable', {}, 'session')).toEqual({ result: 'ok' });
        expect(guest.debugger.calls).toEqual([['Page.enable', {}, 'session']]);
        guest.debugger.emit('message', {}, 'Page.loadEventFired', {}, 'session');
        expect(events.messages).toEqual([['Page.loadEventFired', {}, 'session']]);

        attachment.close();
        attachment.close();
        for (const name of ['destroyed', 'devtools-opened']) {
            expect(guest.listeners(name)).toEqual([unrelated]);
        }
        for (const name of ['message', 'detach']) {
            expect(guest.debugger.listeners(name)).toEqual([unrelated]);
        }
        expect(guest.debugger.detachCount).toBe(1);
        expect(other.debugger.isAttached()).toBe(true);
        expect(events.closed).toEqual(['Guest debugger closed']);
    });

    test('refuses existing attachments and Inspect and leaves failed attaches clean', () => {
        const guest = new FakeGuest();
        guest.debugger.attached = true;
        expect(() => attachGuestDebugger(guest, callbacks())).toThrow('unavailable');
        guest.debugger.attached = false;
        guest.inspecting = true;
        expect(() => attachGuestDebugger(guest, callbacks())).toThrow('unavailable');
        guest.inspecting = false;
        expect(() => attachGuestDebugger(guest, { ...callbacks(), isInspecting: () => true })).toThrow('unavailable');
        guest.debugger.attachError = new Error('Attach failed');
        expect(() => attachGuestDebugger(guest, callbacks())).toThrow('Attach failed');
        expect(guest.eventNames()).toEqual([]);
        expect(guest.debugger.eventNames()).toEqual([]);
        expect(guest.debugger.detachCount).toBe(0);
    });

    test('ends an active command on Inspect and ignores its eventual result', async () => {
        const guest = new FakeGuest();
        const events = callbacks();
        const attachment = attachGuestDebugger(guest, events);
        let complete: (result: unknown) => void = () => {};
        guest.debugger.answer = new Promise((resolve) => {
            complete = resolve;
        });

        const active = attachment.sendCommand('Runtime.evaluate');
        expect(guest.debugger.calls).toHaveLength(1);
        guest.inspecting = true;
        guest.emit('devtools-opened');
        await expect(active).rejects.toThrow('Inspect opened');
        complete({ result: 'late' });
        await expect(attachment.sendCommand('Page.enable')).rejects.toThrow('closed');
        expect(guest.debugger.calls).toHaveLength(1);
        expect(guest.debugger.detachCount).toBe(1);
        expect(events.closed).toEqual(['Inspect opened']);
    });

    test('leaves a replacement attachment alone after native detach', () => {
        const guest = new FakeGuest();
        const events = callbacks();
        const attachment = attachGuestDebugger(guest, events);
        guest.debugger.attached = false;
        guest.debugger.emit('detach', {}, 'Replaced');
        guest.debugger.attach();
        attachment.close();
        expect(guest.debugger.isAttached()).toBe(true);
        expect(guest.debugger.detachCount).toBe(0);
        expect(events.closed).toEqual(['Replaced']);
    });

    test('cleans up destroyed guests without calling detach on them', () => {
        const guest = new FakeGuest();
        const events = callbacks();
        attachGuestDebugger(guest, events);
        guest.destroyed = true;
        guest.emit('destroyed');
        expect(guest.eventNames()).toEqual([]);
        expect(guest.debugger.eventNames()).toEqual([]);
        expect(guest.debugger.detachCount).toBe(0);
        expect(events.closed).toEqual(['Guest destroyed']);
    });
});
