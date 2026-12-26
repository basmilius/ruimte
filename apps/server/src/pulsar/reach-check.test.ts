import { describe, expect, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import type { ReachProbe } from '@ruimte/contracts';
import type { IceTarget } from './ice-probe.ts';
import { AUTOMATIC_GAP_MS, ReachChecker, RETRY_PAUSES_MS, type ReachCheckerOptions } from './reach-check.ts';

const QUIET = { log: () => undefined, warn: () => undefined };

function checker(patch: Partial<ReachCheckerOptions> = {}) {
    const clock = new ManualClock();
    const state = { network: 'en0=192.168.1.2', probed: [] as string[], connected: true };
    const reach = new ReachChecker({
        broker: () => ({ url: 'wss://broker.example.com', connected: state.connected }),
        iceServers: () => [
            { urls: 'stun:turn.example.com:3478' },
            { urls: ['turn:turn.example.com:3478', 'turn:turn.example.com:3478'], username: 'u', credential: 'c' }
        ],
        granted: () => true,
        lanDoor: () => ({ wanted: true, listening: true, port: 4220, addresses: 1 }),
        tunnel: async () => null,
        probe: async (target: IceTarget): Promise<ReachProbe> => {
            state.probed.push(target.url);
            return { kind: target.kind, url: target.url, transport: target.transport, outcome: 'ok' };
        },
        network: () => state.network,
        clock,
        log: QUIET,
        ...patch
    });
    return { reach, state, clock };
}

/* A relay that refuses until it is told not to, with what the machine logged about it. */
function refusing() {
    const relay = { outcome: 'refused' as ReachProbe['outcome'], asked: 0, held: null as Promise<void> | null };
    const lines: string[] = [];
    const made = checker({
        iceServers: () => [{ urls: 'turn:turn.example.com:3478', username: 'u', credential: 'c' }],
        probe: async ({ kind, url, transport }) => {
            relay.asked += 1;
            await relay.held;
            return { kind, url, transport, outcome: relay.outcome };
        },
        log: { log: (line: string) => lines.push(line), warn: () => undefined }
    });

    /* Moves the clock and lets the check it started finish. */
    const pass = async (ms: number): Promise<void> => {
        made.clock.advance(ms);
        await new Promise((resolve) => setImmediate(resolve));
    };

    return { ...made, relay, lines, pass };
}

describe('the reach check', () => {
    test('asks each server once and keeps the verdict with its facts', async () => {
        const { reach, state, clock } = checker();
        const check = await reach.check();
        expect(state.probed).toEqual(['stun:turn.example.com:3478', 'turn:turn.example.com:3478']);
        expect(check).toMatchObject({ checkedAt: clock.now(), cause: 'ok', severity: 'ok' });
        expect(await reach.current()).toBe(check);
    });

    test('a check asked while one runs is that same check', async () => {
        const { reach } = checker();
        const [first, second] = await Promise.all([reach.check(), reach.check()]);
        expect(first).toBe(second);
    });

    test('reading it checks again only when the network changed', async () => {
        const { reach, state } = checker();
        const first = await reach.current();
        expect(await reach.current()).toBe(first);
        state.network = 'en0=10.0.0.4';
        expect(await reach.current()).not.toBe(first);
    });

    test('a broker that settles right after a check is not checked again, one later is', async () => {
        const { reach, state, clock } = checker();
        await reach.check();
        state.probed = [];
        clock.advance(AUTOMATIC_GAP_MS - 1);
        reach.brokerSettled();
        await Promise.resolve();
        expect(state.probed).toEqual([]);
        clock.advance(1);
        reach.brokerSettled();
        expect(state.probed.length).toBeGreaterThan(0);
    });

    test('a broker that settles right after a check that missed it is checked again', async () => {
        const { reach, state } = checker();
        state.connected = false;
        await reach.check();
        state.connected = true;
        reach.brokerSettled();
        expect(state.probed).not.toEqual([]);
        expect((await reach.check()).cause).toBe('ok');
    });

    test('a broker that settles while a check runs without it is checked once that is done', async () => {
        const tunnel = Promise.withResolvers<string | null>();
        const { reach, state } = checker({ tunnel: () => tunnel.promise });
        state.connected = false;
        const first = reach.check();
        state.connected = true;
        reach.brokerSettled();
        tunnel.resolve(null);
        expect((await first).cause).toBe('broker-unreachable');
        expect(state.probed).not.toEqual([]);
        expect((await reach.check()).cause).toBe('ok');
    });

    test('a refusal is logged with what each server answered, and without the credentials', async () => {
        const lines: string[] = [];
        const { reach } = checker({
            iceServers: () => [{ urls: ['turn:turn.example.com:3478?transport=udp'], username: 'some-user', credential: 'some-credential' }],
            probe: async ({ kind, url, transport }) => ({ kind, url, transport, outcome: 'refused', error: 'Allocate answered 486 Allocation Quota Reached' }),
            log: { log: (line: string) => lines.push(line), warn: () => undefined }
        });
        await reach.check();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toEndWith('Refused: turn:turn.example.com:3478?transport=udp over udp (Allocate answered 486 Allocation Quota Reached).');
        expect(lines[0]).not.toContain('some-');
    });

    test('without the broker no server is asked', async () => {
        const { reach, state } = checker();
        state.connected = false;
        expect((await reach.check()).cause).toBe('broker-unreachable');
        expect(state.probed).toEqual([]);
    });
});

describe('a relay that refuses', () => {
    test('is asked again with growing pauses, and said once', async () => {
        const { reach, relay, lines, pass } = refusing();
        await reach.check();

        for (const pause of [...RETRY_PAUSES_MS, RETRY_PAUSES_MS.at(-1)!]) {
            const before = relay.asked;
            await pass(pause - 1);
            expect(relay.asked).toBe(before);
            await pass(1);
            expect(relay.asked).toBe(before + 1);
        }

        expect(lines).toHaveLength(1);
    });

    test('is left alone once it takes the machine, and starts over with the short pause at the next refusal', async () => {
        const { reach, relay, lines, pass } = refusing();
        await reach.check();
        await pass(RETRY_PAUSES_MS[0]!);
        relay.outcome = 'ok';
        await pass(RETRY_PAUSES_MS[1]!);
        expect((await reach.current()).cause).toBe('ok');
        expect(lines).toHaveLength(2);
        const asked = relay.asked;
        await pass(24 * 60 * 60_000);
        expect(relay.asked).toBe(asked);

        relay.outcome = 'refused';
        await reach.check();
        await pass(RETRY_PAUSES_MS[0]!);
        expect(relay.asked).toBe(asked + 2);
    });

    test('is not asked while the broker is gone, and again from the reconnect on', async () => {
        const { reach, state, relay, pass } = refusing();
        await reach.check();
        state.connected = false;
        await pass(24 * 60 * 60_000);
        expect(relay.asked).toBe(1);

        state.connected = true;
        reach.brokerSettled();
        await pass(0);
        expect(relay.asked).toBe(2);
        await pass(RETRY_PAUSES_MS[0]!);
        expect(relay.asked).toBe(3);
    });

    test('is not asked twice at once when a person checks while the retry is due', async () => {
        const { reach, relay, pass } = refusing();
        await reach.check();
        let open = (): void => undefined;
        relay.held = new Promise((resolve) => {
            open = resolve;
        });
        const asked = reach.check();
        await pass(RETRY_PAUSES_MS[0]!);
        expect(relay.asked).toBe(2);
        relay.held = null;
        open();
        await asked;
        await pass(RETRY_PAUSES_MS.at(-1)!);
        expect(relay.asked).toBe(3);
    });

    test('is not asked after the machine stopped, also when a check was still running', async () => {
        const { reach, relay, pass } = refusing();
        await reach.check();
        const last = reach.check();
        reach.stop();
        await last;
        await pass(24 * 60 * 60_000);
        expect(relay.asked).toBe(2);
    });
});
