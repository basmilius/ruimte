import { describe, expect, test } from 'bun:test';
import type { ServerFrame } from '@ruimte/contracts';
import { computerSetup, FakeHelper } from '../computer/computer-test-helpers.ts';
import { Dispatcher } from '../dispatcher.ts';
import type { ClientConnection } from '../wire.ts';
import { computerArea } from './computer.ts';

function request(type: string, payload: unknown = {}): string {
    return JSON.stringify({ id: type, type, payload });
}

describe('computer handlers', () => {
    test('a helper that fails a grant answers with its code', async () => {
        const helper = new FakeHelper();
        const send = helper.send.bind(helper);
        helper.send = async (request) => (request.command === 'doctor' ? { ok: false, error: 'The helper broke' } : send(request));
        const { computer } = await computerSetup({ helper });
        const dispatcher = new Dispatcher();
        computerArea({ computer }).handlers?.(dispatcher);
        const frames: ServerFrame[] = [];
        const client: ClientConnection = { id: 'client-1', send: (frame) => frames.push(frame) };

        await dispatcher.handle(client, request('computer.requestGrant', { grant: 'accessibility' }));
        expect(frames.at(-1)).toMatchObject({ ok: false, error: { code: 'helper-error' } });
    });
});
