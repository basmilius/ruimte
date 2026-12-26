import { describe, expect, test } from 'bun:test';
import type { ReachProbe } from '@ruimte/contracts';
import type { IceTarget } from './ice-probe.ts';
import { AUTOMATIC_GAP_MS, ReachChecker, type ReachCheckerOptions } from './reach-check.ts';

const QUIET = { log: () => undefined, warn: () => undefined };

function checker(patch: Partial<ReachCheckerOptions> = {}) {
    const state = { now: 1_000, network: 'en0=192.168.1.2', probed: [] as string[], connected: true };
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
        now: () => state.now,
        log: QUIET,
        ...patch
    });
    return { reach, state };
}

describe('the reach check', () => {
    test('asks each server once and keeps the verdict with its facts', async () => {
        const { reach, state } = checker();
        const check = await reach.check();
        expect(state.probed).toEqual(['stun:turn.example.com:3478', 'turn:turn.example.com:3478']);
        expect(check).toMatchObject({ checkedAt: 1_000, cause: 'ok', severity: 'ok' });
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
        const { reach, state } = checker();
        await reach.check();
        state.probed = [];
        state.now += AUTOMATIC_GAP_MS - 1;
        reach.brokerSettled();
        await Promise.resolve();
        expect(state.probed).toEqual([]);
        state.now += 1;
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
