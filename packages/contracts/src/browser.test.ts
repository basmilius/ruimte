import { describe, expect, test } from 'bun:test';
import {
    BROWSER_CONTROL_COMMAND_MAX_BYTES,
    BROWSER_CONTROL_EVENT_MAX_BYTES,
    BROWSER_CONTROL_REPLY_MAX_BYTES,
    BROWSER_EVENT_SCHEMAS,
    BROWSER_REQUEST_SCHEMAS,
    BrowserControlSetPayloadSchema,
    BrowserHoldPayloadSchema,
    BrowserInputPayloadSchema,
    type BrowserControlBinding
} from './browser.ts';

const binding: BrowserControlBinding = {
    version: 1,
    target: { projectId: 'project', kind: 'node', id: 'browser' },
    pageId: 'page',
    generation: 'generation',
    route: 'route'
};
const message = { binding, seq: 1 };
const command = { ...message, requestId: 'request', deadline: 1_800_000_000_000, method: 'Runtime.evaluate', params: {} };
const reply = { ...message, requestId: 'request', result: {} };
const event = { ...message, method: 'Runtime.consoleAPICalled', params: {} };

describe('browser contracts', () => {
    test('accepts bounded input and rejects unbounded pasted text', () => {
        expect(BrowserInputPayloadSchema.safeParse({ browserId: 'node-1', input: { kind: 'pointer', phase: 'down', x: 20, y: 30 } }).success).toBe(true);
        expect(BrowserInputPayloadSchema.safeParse({ browserId: 'node-1', input: { kind: 'text', text: 'x'.repeat(65537) } }).success).toBe(false);
    });

    test('binds commands, replies, events and both directions of closing to the same versioned page identity', () => {
        const messages = [
            [BROWSER_EVENT_SCHEMAS['browser.controlCommand'], command],
            [BROWSER_REQUEST_SCHEMAS['browser.controlReply'].payload, reply],
            [BROWSER_REQUEST_SCHEMAS['browser.controlEvent'].payload, event],
            [BROWSER_EVENT_SCHEMAS['browser.controlClose'], message],
            [BROWSER_REQUEST_SCHEMAS['browser.controlClose'].payload, message],
            [BROWSER_EVENT_SCHEMAS['browser.controlClosed'], message],
            [BROWSER_REQUEST_SCHEMAS['browser.controlClosed'].payload, message],
            [BROWSER_EVENT_SCHEMAS['browser.controlPorts'], { ...message, reservedPorts: [4210, 65535] }]
        ] as const;
        for (const [schema, payload] of messages) {
            expect(schema.safeParse(payload).success).toBe(true);
            expect(schema.safeParse({ ...payload, binding: { ...binding, version: 2 } }).success).toBe(false);
            expect(schema.safeParse({ ...payload, binding: { ...binding, generation: '' } }).success).toBe(false);
            expect(schema.safeParse({ ...payload, binding: { ...binding, target: { ...binding.target, kind: 'canvas' } } }).success).toBe(false);
            expect(schema.safeParse({ ...payload, seq: 1.5 }).success).toBe(false);
        }
        expect(BROWSER_EVENT_SCHEMAS['browser.controlPorts'].safeParse({ ...message, reservedPorts: [65536] }).success).toBe(false);
    });

    test('rejects malformed calls and requires exactly one reply outcome', () => {
        const commandSchema = BROWSER_EVENT_SCHEMAS['browser.controlCommand'];
        const replySchema = BROWSER_REQUEST_SCHEMAS['browser.controlReply'].payload;
        const eventSchema = BROWSER_REQUEST_SCHEMAS['browser.controlEvent'].payload;
        const error = { code: -32000, message: 'Failure' };
        expect(commandSchema.safeParse({ ...command, deadline: 0 }).success).toBe(false);
        expect(commandSchema.safeParse({ ...command, params: [] }).success).toBe(false);
        expect(eventSchema.safeParse({ ...event, params: null }).success).toBe(false);
        expect(replySchema.safeParse({ ...message, requestId: 'request', error }).success).toBe(true);
        expect(replySchema.safeParse({ ...reply, error }).success).toBe(false);
        expect(replySchema.safeParse({ ...message, requestId: 'request' }).success).toBe(false);
    });

    test('counts the entire encoded message in bytes and accepts a 349,000-character script', () => {
        const commandSchema = BROWSER_EVENT_SCHEMAS['browser.controlCommand'];
        const replySchema = BROWSER_REQUEST_SCHEMAS['browser.controlReply'].payload;
        const eventSchema = BROWSER_REQUEST_SCHEMAS['browser.controlEvent'].payload;
        expect(commandSchema.safeParse({ ...command, params: { expression: 'x'.repeat(349_000) } }).success).toBe(true);
        const emptyCommand = { ...command, params: { expression: '' } };
        const available = BROWSER_CONTROL_COMMAND_MAX_BYTES - new TextEncoder().encode(JSON.stringify(emptyCommand)).byteLength;
        expect(commandSchema.safeParse({ ...command, params: { expression: 'x'.repeat(available) } }).success).toBe(true);
        expect(commandSchema.safeParse({ ...command, params: { expression: 'x'.repeat(available + 1) } }).success).toBe(false);
        expect(replySchema.safeParse({ ...reply, result: { text: 'é'.repeat(BROWSER_CONTROL_REPLY_MAX_BYTES / 2) } }).success).toBe(false);
        expect(eventSchema.safeParse({ ...event, params: { text: 'é'.repeat(BROWSER_CONTROL_EVENT_MAX_BYTES / 2) } }).success).toBe(false);
    });

    test('requires a page to enable control, allows disabling without a holder and rejects mixed stop operations', () => {
        const update = { version: 1, target: binding.target, expectedGeneration: null };
        const enable = { ...update, enabled: true, pageId: binding.pageId, route: binding.route };
        const stopAll = { version: 1, projectId: binding.target.projectId, stopAll: true };
        expect(BrowserControlSetPayloadSchema.safeParse(enable).success).toBe(true);
        expect(BrowserControlSetPayloadSchema.safeParse({ ...update, enabled: false }).success).toBe(true);
        expect(BrowserControlSetPayloadSchema.safeParse(stopAll).success).toBe(true);
        expect(BrowserControlSetPayloadSchema.safeParse({ ...enable, route: undefined }).success).toBe(false);
        expect(BrowserControlSetPayloadSchema.safeParse({ ...enable, expectedGeneration: undefined }).success).toBe(false);
        expect(BrowserControlSetPayloadSchema.safeParse({ ...stopAll, target: binding.target }).success).toBe(false);
        expect(BrowserControlSetPayloadSchema.safeParse({ ...stopAll, version: 2 }).success).toBe(false);
    });

    test('keeps old holds valid and validates a supplied control identity', () => {
        const state = { browserId: 'browser', url: '', title: '', loading: false, canGoBack: false, canGoForward: false, error: null };
        const control = { version: 1, target: binding.target, pageId: binding.pageId, route: binding.route, partition: 'persist:ruimte' };
        expect(BrowserHoldPayloadSchema.safeParse({ state }).success).toBe(true);
        expect(BrowserHoldPayloadSchema.safeParse({ state, control }).success).toBe(true);
        expect(BrowserHoldPayloadSchema.safeParse({ state, control: { ...control, version: 2 } }).success).toBe(false);
        expect(BrowserHoldPayloadSchema.safeParse({ state, control: { ...control, partition: '' } }).success).toBe(false);
    });
});
