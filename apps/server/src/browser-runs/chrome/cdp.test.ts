import { beforeEach, describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import { turnOver } from '../../testing/settle.ts';
import { CdpConnection } from './cdp.ts';

let out: PassThrough;
let incoming: PassThrough;
let connection: CdpConnection;
let sent: unknown[];

beforeEach(() => {
    out = new PassThrough();
    incoming = new PassThrough();
    connection = new CdpConnection(out, incoming);
    sent = [];
    // Every command is one write, and a NUL ends it.
    out.on('data', (chunk: Buffer) => sent.push(JSON.parse(chunk.toString().slice(0, -1))));
});

function frame(message: unknown): Buffer {
    return Buffer.from(`${JSON.stringify(message)}\0`);
}

describe('the protocol over pipes', () => {
    test('answers find their command, in any order', async () => {
        const first = connection.send('Page.enable', {}, 'a');
        const second = connection.send('Page.navigate', { url: 'x' });
        await turnOver();
        expect(sent).toEqual([
            { id: 1, method: 'Page.enable', params: {}, sessionId: 'a' },
            { id: 2, method: 'Page.navigate', params: { url: 'x' } }
        ]);
        incoming.write(Buffer.concat([frame({ id: 2, result: { ok: true } }), frame({ id: 1, error: { message: 'No target' } })]));

        expect(await second).toEqual({ ok: true });
        await expect(first).rejects.toThrow('No target');
    });

    test('a message cut anywhere arrives whole, a character of several bytes included', async () => {
        const heard: unknown[] = [];
        connection.on('a', 'Runtime.consoleAPICalled', (params) => heard.push(params));
        const bytes = Buffer.concat([
            frame({ sessionId: 'a', method: 'Runtime.consoleAPICalled', params: { text: 'café ☕' } }),
            frame({ sessionId: 'b', method: 'Runtime.consoleAPICalled', params: { text: 'another page' } })
        ]);
        for (const byte of bytes) {
            incoming.write(Uint8Array.of(byte));
        }
        await turnOver();
        expect(heard).toEqual([{ text: 'café ☕' }]);
    });

    test('a browser that goes ends every command that waits and refuses the next', async () => {
        const waiting = connection.send('Page.enable');
        incoming.destroy();
        await expect(waiting).rejects.toThrow('The browser is gone');
        await expect(connection.send('Page.enable')).rejects.toThrow('The browser is gone');
    });
});
