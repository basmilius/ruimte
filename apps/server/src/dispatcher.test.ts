import { describe, expect, test } from 'bun:test';
import { CodedError } from '@adecore/agents';
import { BUNDLE_PUT_REQUEST_KIND, encodeBundlePutRequest, type ServerFrame } from '@ruimte/contracts';
import { Dispatcher } from './dispatcher.ts';
import type { ClientConnection } from './wire.ts';

class FakeSocket implements ClientConnection {
    readonly id = 'client-1';
    readonly frames: ServerFrame[] = [];

    send(frame: ServerFrame): void {
        this.frames.push(frame);
    }

    last(): ServerFrame {
        const frame = this.frames.at(-1);
        if (!frame) {
            throw new Error('Nothing was sent');
        }
        return frame;
    }
}

function makeDispatcher(): Dispatcher {
    const dispatcher = new Dispatcher();
    dispatcher.register('server.hello', () => ({ version: '1.2.3', platform: 'test', home: '/tmp/home' }));
    return dispatcher;
}

describe('Dispatcher', () => {
    test('tells its observers when a request starts, and hands them what it registered to count, from its payload when that decides', async () => {
        const heard: string[] = [];
        const dispatcher = new Dispatcher();
        dispatcher.register('server.hello', () => ({ version: '1', platform: 'test', home: '/tmp/home' }), { count: ['actions.device'] });
        dispatcher.register('fs.read', () => ({ text: 'x' }) as never, {
            count: (payload) => [{ counter: 'files.opened', once: payload.path }]
        });
        dispatcher.observe({
            started: (type) => heard.push(`started ${type}`),
            answered: (type, _ms, counts) => heard.push(`${type} ${JSON.stringify(counts)}`)
        });
        await dispatcher.handle(new FakeSocket(), JSON.stringify({ id: 'r1', type: 'server.hello', payload: {} }));
        await dispatcher.handle(new FakeSocket(), JSON.stringify({ id: 'r2', type: 'fs.read', payload: { path: '/work/a.ts' } }));
        expect(heard).toEqual([
            'started server.hello',
            'server.hello ["actions.device"]',
            'started fs.read',
            'fs.read [{"counter":"files.opened","once":"/work/a.ts"}]'
        ]);
    });

    test('accepts a binary frame', async () => {
        const socket = new FakeSocket();
        await makeDispatcher().handle(socket, new TextEncoder().encode(JSON.stringify({ id: 'r2', type: 'server.hello', payload: {} })));
        expect(socket.last()).toEqual({ id: 'r2', ok: true, result: { version: '1.2.3', platform: 'test', home: '/tmp/home' } });
    });

    test('replies unknown-request for a type without a handler and a type the contracts do not know', async () => {
        const socket = new FakeSocket();
        await makeDispatcher().handle(socket, JSON.stringify({ id: 'r3', type: 'session.list', payload: {} }));
        expect(socket.last()).toEqual({ id: 'r3', ok: false, error: { code: 'unknown-request', message: 'Unknown request type: session.list' } });
        await makeDispatcher().handle(socket, JSON.stringify({ id: 'r4', type: 'nope', payload: {} }));
        expect(socket.last()).toMatchObject({ id: 'r4', ok: false, error: { code: 'unknown-request' } });
    });

    test('replies bad-request, keeping the id only when it is usable', async () => {
        const socket = new FakeSocket();
        await makeDispatcher().handle(socket, '{not json');
        expect(socket.last()).toMatchObject({ id: null, ok: false, error: { code: 'bad-request' } });
        await makeDispatcher().handle(socket, JSON.stringify({ id: 'r5', payload: {} }));
        expect(socket.last()).toMatchObject({ id: 'r5', ok: false, error: { code: 'bad-request' } });
        await makeDispatcher().handle(socket, JSON.stringify({ id: 7, type: 'server.hello', payload: {} }));
        expect(socket.last()).toMatchObject({ id: null, ok: false, error: { code: 'bad-request' } });
    });

    test('replies bad-request when the payload fails the schema of its type', async () => {
        const socket = new FakeSocket();
        const dispatcher = makeDispatcher();
        dispatcher.register('session.write', () => ({}));
        await dispatcher.handle(socket, JSON.stringify({ id: 'r6', type: 'session.write', payload: { sessionId: 'n1' } }));
        expect(socket.last()).toMatchObject({ id: 'r6', ok: false, error: { code: 'bad-request' } });
    });

    test('maps a coded error of any domain, thrown or rejected, to its code, and anything else to internal', async () => {
        class DomainError extends CodedError<'domain-refused'> {}
        const socket = new FakeSocket();
        const dispatcher = new Dispatcher();
        dispatcher.register('session.kill', () => {
            throw new DomainError('domain-refused', 'Refused at once');
        });
        dispatcher.register('session.detach', () => Promise.reject(new DomainError('domain-refused', 'Refused later')));
        dispatcher.register('session.resize', () => {
            throw new TypeError('boom');
        });
        await dispatcher.handle(socket, JSON.stringify({ id: 'r9', type: 'session.kill', payload: { sessionId: 'n1' } }));
        expect(socket.last()).toEqual({ id: 'r9', ok: false, error: { code: 'domain-refused', message: 'Refused at once' } });
        await dispatcher.handle(socket, JSON.stringify({ id: 'r10', type: 'session.detach', payload: { sessionId: 'n1' } }));
        expect(socket.last()).toEqual({ id: 'r10', ok: false, error: { code: 'domain-refused', message: 'Refused later' } });
        await dispatcher.handle(socket, JSON.stringify({ id: 'r8', type: 'session.resize', payload: { sessionId: 'n1', cols: 80, rows: 24 } }));
        expect(socket.last()).toEqual({ id: 'r8', ok: false, error: { code: 'internal', message: 'Request failed' } });
    });

    test('refuses an owner-only request from a client that did not present the local secret, before its handler runs', async () => {
        let runs = 0;
        const dispatcher = new Dispatcher();
        dispatcher.register(
            'endpoint.leaveAccount',
            () => {
                runs += 1;
                return { revoked: 0 };
            },
            { owner: true }
        );
        const frame = JSON.stringify({ id: 'r11', type: 'endpoint.leaveAccount', payload: {} });

        const guest = Object.assign(new FakeSocket(), { access: { reachability: 'tunnel' as const, sessionId: 'session-1' } });
        await dispatcher.handle(guest, frame);
        expect(guest.last()).toMatchObject({ id: 'r11', ok: false, error: { code: 'forbidden' } });
        const unknown = new FakeSocket();
        await dispatcher.handle(unknown, frame);
        expect(unknown.last()).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(runs).toBe(0);

        const owner = Object.assign(new FakeSocket(), { access: { reachability: 'loopback' as const, sessionId: null } });
        await dispatcher.handle(owner, frame);
        expect(owner.last()).toEqual({ id: 'r11', ok: true, result: { revoked: 0 } });
        expect(runs).toBe(1);
    });

    test('refuses a second handler for the same type', () => {
        const dispatcher = makeDispatcher();
        expect(() => dispatcher.register('server.hello', () => ({ version: '', platform: '', home: '' }))).toThrow('already registered');
    });
});

describe('Dispatcher and a peer', () => {
    const PEER = { reachability: 'lan', sessionId: 'peer-session', peer: { machineId: 'machine-a' } } as const;

    class PeerSocket extends FakeSocket {
        readonly access = PEER;
    }

    function listed(): Dispatcher {
        const dispatcher = new Dispatcher();
        dispatcher.register('server.hello', () => ({ version: '1', platform: 'test', home: '/home' }));
        dispatcher.register('server.ping', () => ({ time: 1 }), { peer: true });
        return dispatcher;
    }

    test('answers a request on the peer list and refuses every other as forbidden before its handler runs', async () => {
        const dispatcher = listed();
        let ran = 0;
        dispatcher.register('fs.read', () => {
            ran += 1;
            return {} as never;
        });
        const socket = new PeerSocket();

        await dispatcher.handle(socket, JSON.stringify({ id: 'r1', type: 'server.ping', payload: {} }));
        expect(socket.last()).toMatchObject({ id: 'r1', ok: true });
        for (const type of ['server.hello', 'fs.read', 'session.create', 'auth.revoke', 'endpoint.signRegistration', 'not-a-request']) {
            await dispatcher.handle(socket, JSON.stringify({ id: type, type, payload: {} }));
            expect(socket.last()).toMatchObject({ id: type, ok: false, error: { code: 'forbidden' } });
        }
        expect(ran).toBe(0);
    });

    test('refuses a peer on every owner-only request, and refuses to register one that is both', async () => {
        const dispatcher = listed();
        dispatcher.register('endpoint.leaveAccount', () => ({ revoked: 0 }), { owner: true });
        const socket = new PeerSocket();
        await dispatcher.handle(socket, JSON.stringify({ id: 'r1', type: 'endpoint.leaveAccount', payload: {} }));
        expect(socket.last()).toMatchObject({ ok: false, error: { code: 'forbidden' } });
        expect(() => dispatcher.register('endpoint.signRegistration', () => ({}) as never, { owner: true, peer: true })).toThrow(/owner-only/);
        expect(dispatcher.has('endpoint.signRegistration')).toBe(false);
    });

    test('lists the peer requests apart from the rest', () => {
        const dispatcher = listed();
        expect(dispatcher.peerTypes()).toEqual(['server.ping']);
        expect(dispatcher.types()).toEqual(['server.hello', 'server.ping']);
    });

    test('dispatches binary bundle-put requests with the same peer access rules and refuses malformed frames', async () => {
        const dispatcher = new Dispatcher();
        const received: Array<{ type: string; bundleId: string; offset: number; bytes: Uint8Array }> = [];
        dispatcher.register('git.bundlePut', () => ({ received: 0 }));
        dispatcher.registerBinary('git.bundlePut', (payload, bytes) => {
            received.push({ type: 'git.bundlePut', bundleId: payload.bundleId, offset: payload.offset, bytes });
            return { received: payload.offset + bytes.byteLength };
        });
        dispatcher.register('peer.bundlePut', () => ({ received: 0 }), { peer: true });
        dispatcher.registerBinary('peer.bundlePut', (payload, bytes) => {
            received.push({ type: 'peer.bundlePut', bundleId: payload.bundleId, offset: payload.offset, bytes });
            return { received: payload.offset + bytes.byteLength };
        });

        const client = new FakeSocket();
        await dispatcher.handle(
            client,
            encodeBundlePutRequest('b1', 'git.bundlePut', { bundleId: 'bundle-1', offset: 0, total: 3 }, new Uint8Array([1, 2, 3]))
        );
        expect(client.last()).toEqual({ id: 'b1', ok: true, result: { received: 3 } });

        const peer = new PeerSocket();
        await dispatcher.handle(peer, encodeBundlePutRequest('b2', 'git.bundlePut', { bundleId: 'bundle-1', offset: 0 }, new Uint8Array([4])));
        expect(peer.last()).toMatchObject({ id: 'b2', ok: false, error: { code: 'forbidden' } });

        await dispatcher.handle(peer, encodeBundlePutRequest('b3', 'peer.bundlePut', { bundleId: 'bundle-2', offset: 5 }, new Uint8Array([7, 8])));
        expect(peer.last()).toEqual({ id: 'b3', ok: true, result: { received: 7 } });

        await dispatcher.handle(client, Uint8Array.of(BUNDLE_PUT_REQUEST_KIND, 0, 0, 0, 99, 123));
        expect(client.last()).toMatchObject({ id: null, ok: false, error: { code: 'bad-request' } });

        expect(received).toEqual([
            { type: 'git.bundlePut', bundleId: 'bundle-1', offset: 0, bytes: new Uint8Array([1, 2, 3]) },
            { type: 'peer.bundlePut', bundleId: 'bundle-2', offset: 5, bytes: new Uint8Array([7, 8]) }
        ]);
    });
});
