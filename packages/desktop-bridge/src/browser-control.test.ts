import { expect, test } from 'bun:test';
import type { BrowserControlBinding } from '@ruimte/contracts';
import {
    parseBrowserControlAttachment,
    parseBrowserControlFromDesktop,
    parseBrowserControlPorts,
    parseBrowserControlToDesktop,
    subscribeBrowserControl
} from './browser-control.ts';

const binding: BrowserControlBinding = {
    version: 1,
    target: { projectId: 'project', kind: 'node', id: 'browser' },
    pageId: 'page',
    generation: 'generation',
    route: 'route'
};
const envelope = { binding, seq: 1 };
const call = { ...envelope, requestId: 'request' };
const command = { kind: 'command', message: { ...call, deadline: 1000, method: 'Page.enable', params: {} } } as const;
const reply = { kind: 'reply', message: { ...call, result: {} } } as const;
const event = { kind: 'event', message: { ...envelope, method: 'Page.frameNavigated', params: {} } } as const;
const close = { kind: 'close', message: envelope } as const;
const closed = { kind: 'closed', message: envelope } as const;

test('validates commands, desktop replies and events, and closing in both directions', () => {
    const error = { kind: 'reply', message: { ...call, error: { code: -1, message: 'Unavailable' } } } as const;
    for (const message of [command, close, closed]) {
        expect(parseBrowserControlToDesktop(message)).toEqual(message);
    }
    for (const message of [reply, error, event, close, closed]) {
        expect(parseBrowserControlFromDesktop(message)).toEqual(message);
    }
    expect(parseBrowserControlFromDesktop(command)).toBeNull();
    expect(parseBrowserControlToDesktop(reply)).toBeNull();
    expect(parseBrowserControlToDesktop(event)).toBeNull();
});

test('rejects unknown versions and malformed messages in both directions', () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    for (const [parse, messages] of [
        [parseBrowserControlToDesktop, [command, close, closed]],
        [parseBrowserControlFromDesktop, [reply, event, close, closed]]
    ] as const) {
        for (const { kind, message } of messages) {
            expect(parse({ kind, message: { ...message, binding: { ...binding, version: 2 } } })).toBeNull();
            expect(parse({ kind, message: { ...message, seq: -1 } })).toBeNull();
        }
        expect(parse({ kind: 'constructor', message: envelope })).toBeNull();
    }
    expect(parseBrowserControlToDesktop({ ...command, extra: true })).toBeNull();
    expect(parseBrowserControlToDesktop({ kind: 'command', message: { ...command.message, params: [] } })).toBeNull();
    expect(parseBrowserControlToDesktop({ kind: 'command', message: { ...command.message, params: cycle } })).toBeNull();
    expect(parseBrowserControlFromDesktop({ kind: 'reply', message: { ...reply.message, error: { code: -1, message: 'Unavailable' } } })).toBeNull();
});

test('binds one guest to a versioned reservation snapshot and validates subsequent snapshots', () => {
    const ports = { ...envelope, reservedPorts: [4210, 4211] };
    const attachment = { ...ports, webContentsId: 7 };
    expect(parseBrowserControlAttachment(attachment)).toEqual(attachment);
    expect(parseBrowserControlAttachment({ ...attachment, webContentsId: 0 })).toBeNull();
    expect(parseBrowserControlAttachment({ ...attachment, reservedPorts: undefined })).toBeNull();
    expect(parseBrowserControlPorts({ ...ports, seq: 2, reservedPorts: [4212] })).toEqual({ ...ports, seq: 2, reservedPorts: [4212] });
    expect(parseBrowserControlPorts({ ...ports, reservedPorts: [] })).toEqual({ ...ports, reservedPorts: [] });
    expect(parseBrowserControlPorts({ ...ports, reservedPorts: [65536] })).toBeNull();
    expect(parseBrowserControlPorts({ ...ports, binding: { ...binding, version: 2 } })).toBeNull();
});

test('delivers only the subscribed binding and removes the underlying listener exactly once', () => {
    let deliver = (_value: unknown) => {};
    let removed = 0;
    const received: unknown[] = [];
    const off = subscribeBrowserControl(
        binding,
        (listener) => {
            deliver = listener;
            return () => {
                removed++;
            };
        },
        (message) => received.push(message)
    );
    for (const other of [
        { ...binding, target: { ...binding.target, projectId: 'another' } },
        { ...binding, target: { ...binding.target, kind: 'view' } },
        { ...binding, target: { ...binding.target, id: 'another' } },
        { ...binding, pageId: 'another' },
        { ...binding, route: 'another' },
        { ...binding, generation: 'another' },
        { ...binding, version: 2 }
    ]) {
        deliver({ kind: 'reply', message: { ...reply.message, binding: other } });
    }
    deliver(reply);
    deliver(event);
    deliver(close);
    deliver(closed);
    off();
    off();
    deliver(reply);
    expect(received).toEqual([reply, event, close, closed]);
    expect(removed).toBe(1);
});
