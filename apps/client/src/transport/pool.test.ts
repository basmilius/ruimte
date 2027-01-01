import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { endpoint, FakeLink } from '../../testing/fake-link';
import type { Endpoint } from '../state/endpoints';
import type { TransportStatus } from '../transport-api/transport';
import type { SocketAddress } from './link-transport';
import { TransportPool, type RetryReason } from './pool';

class FakeTransport extends FakeLink {
    url: SocketAddress;
    disposed = false;
    reconnects = 0;
    readonly retries: RetryReason[] = [];

    constructor(url: SocketAddress) {
        super();
        this.url = url;
    }

    override reconnect(): void {
        this.reconnects += 1;
    }

    override retry(reason: RetryReason): void {
        this.retries.push(reason);
    }

    override dispose(): void {
        this.disposed = true;
    }
}

function setup(idleMs = 1) {
    const opened: FakeTransport[] = [];
    const pool = new TransportPool({
        idleMs,
        open: (target: Endpoint) => {
            const transport = new FakeTransport(`${target.wsBaseUrl}/ws`);
            opened.push(transport);
            return transport;
        }
    });
    return { pool, opened };
}

// Fake timers leave setImmediate alone. Each step runs the timers due in that millisecond, then every promise they started.
async function idle(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        jest.advanceTimersByTime(1);
        await new Promise((resolve) => setImmediate(resolve));
    }
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('TransportPool', () => {
    test('one socket per endpoint, and the same one on every hold', () => {
        const { pool, opened } = setup();
        pool.hold(endpoint('a'));
        const first = pool.peek('a');
        pool.hold(endpoint('a'));
        pool.hold(endpoint('b'));
        expect(pool.peek('a')).toBe(first);
        expect(pool.peek('b')).not.toBe(first);
        expect(opened).toHaveLength(2);
        expect(pool.ids()).toEqual(['a', 'b']);
    });

    test('peeking never opens a socket', () => {
        const { pool, opened } = setup();
        expect(pool.peek('a')).toBeNull();
        expect(pool.statusOf('a').noLink).toBe(true);
        expect(opened).toHaveLength(0);
        expect(pool.ids()).toEqual([]);
    });

    test('a hold keeps the socket up and the last release closes it', async () => {
        const { pool, opened } = setup();
        const release = pool.hold(endpoint('a'));
        const second = pool.hold(endpoint('a'));
        await idle();
        expect(opened[0]?.disposed).toBe(false);

        release();
        await idle();
        expect(opened[0]?.disposed).toBe(false);

        second();
        await idle();
        expect(opened[0]?.disposed).toBe(true);
        expect(pool.peek('a')).toBeNull();
        expect(pool.ids()).toEqual([]);
    });

    test('a socket whose last hold went stays up for the grace period, and a hold after that opens a fresh one', async () => {
        const { pool, opened } = setup(1_000);
        pool.hold(endpoint('a'))();
        jest.advanceTimersByTime(999);
        expect(pool.peek('a')).not.toBeNull();
        jest.advanceTimersByTime(1);
        expect(pool.peek('a')).toBeNull();

        pool.hold(endpoint('a'));
        expect(opened).toHaveLength(2);
        expect(opened[1]?.disposed).toBe(false);
    });

    test('releasing twice does not let go of a hold someone else took', async () => {
        const { pool, opened } = setup();
        const release = pool.hold(endpoint('a'));
        release();
        release();
        pool.hold(endpoint('a'));
        await idle();
        expect(opened[0]?.disposed).toBe(false);
    });

    test('reconnecting a machine keeps its transport, so every client built on it stays', () => {
        const { pool, opened } = setup();
        pool.hold(endpoint('a'));
        const held = pool.peek('a');
        pool.reconnect('a');
        pool.reconnect('nobody');
        expect(pool.peek('a')).toBe(held);
        expect(opened).toHaveLength(1);
        expect(opened[0]?.reconnects).toBe(1);
    });

    test('a reason to try reaches the one machine it is about, and a hold is none', () => {
        const { pool, opened } = setup();
        pool.hold(endpoint('a'));
        pool.hold(endpoint('b'));
        pool.hold(endpoint('a'));
        pool.retry('a', 'network');
        pool.retry('nobody', 'person');
        expect(opened.map((transport) => transport.retries)).toEqual([['network'], []]);
    });

    test('dropping an endpoint closes its socket and forgets it', () => {
        const { pool, opened } = setup();
        pool.hold(endpoint('a'));
        pool.drop('a');
        expect(opened[0]?.disposed).toBe(true);
        expect(pool.peek('a')).toBeNull();
    });

    test('a hold released after its machine was forgotten and paired again leaves the new socket alone', async () => {
        const { pool, opened } = setup(1_000);
        const stale = pool.hold(endpoint('a'));
        pool.drop('a');
        pool.hold(endpoint('a'));

        stale();
        jest.advanceTimersByTime(1_000);
        await idle();

        expect(opened).toHaveLength(2);
        expect(opened[1]?.disposed).toBe(false);
        expect(pool.peek('a')).toBe(opened[1]!);
    });

    test('a machine hears only its own status, and the pool hears every one', () => {
        const { pool, opened } = setup();
        pool.hold(endpoint('a'));
        pool.hold(endpoint('b'));
        const forA: TransportStatus[] = [];
        const forB: TransportStatus[] = [];
        let changes = 0;
        pool.subscribeStatus('a', (status) => forA.push(status));
        pool.subscribeStatus('b', (status) => forB.push(status));
        pool.subscribe(() => {
            changes += 1;
        });

        opened[0]!.setStatus('open');
        opened[1]!.setStatus('closed');

        expect(forA).toEqual(['open']);
        expect(forB).toEqual(['closed']);
        expect(changes).toBe(2);
        expect(pool.statusOf('a').status).toBe('open');
        expect(pool.statusOf('unknown').status).toBe('closed');
    });

    test('the status of a machine without a socket is one and the same object', () => {
        const { pool } = setup();
        expect(pool.statusOf('a')).toBe(pool.statusOf('b'));
    });
});
