import { expect, test } from 'bun:test';
import { Dispatcher } from '../dispatcher.ts';
import { SessionPorts } from '../sessions/ports.ts';
import type { ClientAccess } from '../wire.ts';
import { sessionPortsArea } from './session-ports.ts';
import { askOnce, OWNER } from './test-helpers.ts';

test('remote or unproven clients cannot turn a session listener into a local browser URL', async () => {
    const dispatcher = new Dispatcher();
    const ports = new SessionPorts({ machineId: 'owner-machine', sampler: null, probe: null, uid: 501, sessions: () => [], current: () => undefined });
    sessionPortsArea({ ports }).handlers?.(dispatcher);
    const payload = { sessionId: 'one', listener: { pid: 12, startTime: 1234, port: 3000, bindAddress: '127.0.0.1', host: '127.0.0.1' } };
    for (const access of [undefined, { reachability: 'loopback', sessionId: 'remote-owner' }, { reachability: 'lan', sessionId: 'remote-owner' }] as (
        | ClientAccess
        | undefined
    )[]) {
        expect(await askOnce(dispatcher, { id: 'client', access }, 'session.verifyPort', payload)).toMatchObject({
            ok: false,
            error: { code: 'session-port-route-unavailable' }
        });
    }

    expect(await askOnce(dispatcher, { id: 'local', access: OWNER }, 'session.verifyPort', payload)).toMatchObject({
        ok: false,
        error: { code: 'session-port-closed' }
    });
});
