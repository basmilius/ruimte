import { expect, test } from 'bun:test';
import { CandidatePairState, Connection, Message, type RTCPeerConnection } from 'werift';
import { turnOver } from '../testing/settle.ts';
import type { Timers } from '../timers.ts';
import {
    HOLD_MS,
    MISSES_BEFORE_RETURN,
    preferDirect,
    PROBE_AGAIN_MS,
    PROBE_EVERY_MS,
    SUCCEEDED,
    TRY_EVERY_MS,
    TRY_FOR_MS,
    type RouteChange
} from './prefer-direct.ts';

interface FakeRoute {
    protocol: { request(): Promise<void>; turn?: object; close?(): Promise<void> };
    localCandidate: { type: string };
    remoteCandidate: { type: string };
    remoteAddr: [string, number];
    state: CandidatePairState;
    remoteNominated: boolean;
    requestsReceived: number;
}

const RELAY: [string, number] = ['192.0.2.1', 50_000];
const DIRECT: [string, number] = ['198.51.100.7', 40_000];

function route(type: string, remoteAddr: [string, number], over: Partial<FakeRoute> = {}): FakeRoute {
    return {
        protocol: { request: async () => undefined },
        localCandidate: { type: 'host' },
        remoteCandidate: { type },
        remoteAddr,
        state: CandidatePairState.FAILED,
        remoteNominated: false,
        requestsReceived: 0,
        ...over
    };
}

/* An open connection with these routes, on the first one, and the time under the test's control. */
function connection(routes: FakeRoute[], over: { iceControlling?: boolean } = {}) {
    const refreshes: string[] = [];
    const place = {
        turn: { server: RELAY, requestWithRetry: async (request: Message) => refreshes.push(`refresh ${request.getAttributeValue('LIFETIME')}`) },
        request: async () => undefined,
        close: async () => void refreshes.push('closed')
    };
    const checked: FakeRoute[] = [];
    const agent = {
        nominated: routes[0],
        checkList: routes,
        protocols: [...routes.map(({ protocol }) => protocol), place],
        remoteCandidates: [] as Array<{ type: string; host: string; port: number }>,
        iceControlling: false,
        localUsername: 'machine',
        remoteUsername: 'client',
        remotePassword: 'secret',
        consents: 0,
        checkStart: (checkedRoute: FakeRoute) => {
            checked.push(checkedRoute);

            return { awaitable: Promise.resolve() };
        },
        queryConsent: () => {
            agent.consents += 1;
        },
        buildRequest: () => ({}),
        ...over
    };
    const waiting: Array<{ run(): void; ms: number }> = [];
    const timers: Timers = {
        set: (run, ms) => {
            const wait = { run, ms };
            waiting.push(wait);

            return () => {
                const at = waiting.indexOf(wait);

                if (at >= 0) {
                    waiting.splice(at, 1);
                }
            };
        }
    };
    const news: RouteChange[] = [];
    const stop = preferDirect({ iceTransports: [{ connection: agent }] } as unknown as RTCPeerConnection, { told: (change) => news.push(change), timers });

    const pass = async (ms: number): Promise<void> => {
        for (let left = ms; left > 0 && waiting.length > 0;) {
            const wait = waiting.shift()!;
            left -= wait.ms;
            wait.run();
            await turnOver();
        }
    };

    return { agent, checked, news, refreshes, waiting, stop, pass };
}

const working = { state: CandidatePairState.SUCCEEDED, remoteNominated: true };

test('werift still has the parts of its ICE agent this drives', () => {
    const agent = new Connection(false, {}) as unknown as Record<string, unknown>;
    expect(SUCCEEDED).toBe(CandidatePairState.SUCCEEDED);
    expect(agent.checkList).toBeArray();
    expect(agent.remoteCandidates).toBeArray();
    expect(agent.protocols).toBeArray();
    expect([typeof agent.checkStart, typeof agent.queryConsent, typeof agent.buildRequest]).toEqual(['function', 'function', 'function']);
});

test('a connection on a relay moves to a direct route once that answers and the client asked for it', async () => {
    const relay = route('relay', RELAY, working);
    const direct = route('srflx', DIRECT);
    const { agent, checked, news, pass } = connection([relay, direct]);
    expect(checked).toEqual([direct]);

    direct.state = CandidatePairState.SUCCEEDED;
    await pass(TRY_EVERY_MS);
    expect(agent.nominated).toBe(relay);

    direct.remoteNominated = true;
    await pass(TRY_EVERY_MS);
    expect(agent.nominated).toBe(direct);
    expect(agent.consents).toBe(1);
    expect(news).toEqual([{ kind: 'moved', afterMs: 2 * TRY_EVERY_MS }]);
});

test('when werift switched between checks, a failed direct route can still return to the relay', async () => {
    const relay = route('relay', RELAY, working);
    const direct = route('srflx', DIRECT);
    const { agent, news, pass } = connection([relay, direct]);

    Object.assign(direct, working);
    agent.nominated = direct;
    await pass(TRY_EVERY_MS);
    expect(news).toEqual([{ kind: 'moved', afterMs: TRY_EVERY_MS }]);
    expect(agent.consents).toBe(0);

    direct.protocol.request = () => Promise.reject(new Error('timeout'));
    await pass(PROBE_EVERY_MS + (MISSES_BEFORE_RETURN - 1) * PROBE_AGAIN_MS);
    expect(agent.nominated).toBe(relay);
    expect(news.at(-1)).toEqual({ kind: 'returned' });
});

test('the end that chooses needs nobody to ask for the route', () => {
    const direct = route('host', DIRECT, { state: CandidatePairState.SUCCEEDED });
    const { agent } = connection([route('relay', RELAY, working), direct], { iceControlling: true });
    expect(agent.nominated).toBe(direct);
});

test("the client's relay is a relay as well when its check came before its name", async () => {
    const relay = route('prflx', RELAY, working);
    const direct = route('srflx', DIRECT);
    const { agent, checked, news, refreshes, pass } = connection([relay, direct]);
    expect(checked).toEqual([]);

    agent.remoteCandidates.push({ type: 'relay', host: RELAY[0], port: RELAY[1] });
    await pass(PROBE_EVERY_MS);
    expect(checked).toEqual([direct]);

    Object.assign(direct, working);
    await pass(TRY_EVERY_MS);
    expect(agent.nominated).toBe(direct);
    expect(news.map(({ kind }) => kind)).toEqual(['moved']);
    expect(refreshes).toEqual([]);
});

test('the place on the relay goes once the direct route held, not a probe earlier', async () => {
    const { refreshes, news, pass, waiting } = connection([route('relay', RELAY, working), route('srflx', DIRECT, working)]);
    await pass(HOLD_MS - PROBE_EVERY_MS);
    expect(refreshes).toEqual([]);

    await pass(PROBE_EVERY_MS);
    await turnOver();
    expect(refreshes).toEqual(['refresh 0', 'closed']);
    expect(news.map(({ kind }) => kind)).toEqual(['moved', 'released']);
    expect(waiting).toEqual([]);
});

test('a nomination during a probe keeps the relay available if the new route fails', async () => {
    const relay = route('relay', RELAY, working);
    const first = route('srflx', DIRECT, working);
    const second = route('host', ['10.0.0.4', 1], working);
    const { agent, news, pass, refreshes } = connection([relay, first, second]);

    first.protocol.request = async () => {
        agent.nominated = second;
    };
    second.protocol.request = () => Promise.reject(new Error('timeout'));
    await pass(PROBE_EVERY_MS);
    expect(agent.nominated).toBe(second);

    await pass(PROBE_EVERY_MS + (MISSES_BEFORE_RETURN - 1) * PROBE_AGAIN_MS);
    expect(agent.nominated).toBe(relay);
    expect(news.map(({ kind }) => kind)).toEqual(['moved', 'returned']);
    expect(refreshes).toEqual([]);
});

test('a new direct route between probes must hold for the full interval', async () => {
    const first = route('srflx', DIRECT, working);
    const second = route('host', ['10.0.0.4', 1], working);
    const { agent, news, pass, refreshes } = connection([route('relay', RELAY, working), first, second]);
    await pass(HOLD_MS - PROBE_EVERY_MS);
    agent.nominated = second;
    await pass(PROBE_EVERY_MS);
    await pass(HOLD_MS - PROBE_EVERY_MS);
    expect(refreshes).toEqual([]);

    await pass(PROBE_EVERY_MS);
    await turnOver();
    expect(news.map(({ kind }) => kind)).toEqual(['moved', 'released']);
});

test('a client returning to the relay supersedes the earlier nomination and leaves other routes open', async () => {
    const relay = route('relay', RELAY, working);
    const direct = route('srflx', DIRECT, working);
    const other = route('host', ['10.0.0.4', 1]);
    const { agent, news, pass, refreshes, checked } = connection([relay, direct, other]);
    agent.nominated = relay;
    await pass(PROBE_EVERY_MS + TRY_EVERY_MS);
    expect(agent.nominated).toBe(relay);
    expect(news.map(({ kind }) => kind)).toEqual(['moved', 'returned']);
    expect(checked).toContain(other);
    expect(refreshes).toEqual([]);

    Object.assign(other, working);
    await pass(TRY_EVERY_MS);
    expect(agent.nominated).toBe(other);
});

test('a connection that was direct from the start gives its unused place back as well', async () => {
    const { refreshes, news, pass } = connection([route('host', DIRECT, working)]);
    await pass(HOLD_MS);
    await turnOver();
    expect(refreshes).toEqual(['refresh 0', 'closed']);
    expect(news).toEqual([{ kind: 'released' }]);
});

test('a direct route that stops answering sends the connection back to the relay, which keeps its place', async () => {
    const relay = route('relay', RELAY, working);
    const direct = route('srflx', DIRECT, working);
    const { agent, refreshes, news, pass, waiting } = connection([relay, direct]);
    await pass(PROBE_EVERY_MS);
    direct.protocol.request = () => Promise.reject(new Error('timeout'));
    await pass(PROBE_EVERY_MS + (MISSES_BEFORE_RETURN - 2) * PROBE_AGAIN_MS);
    expect(agent.nominated).toBe(direct);

    await pass(PROBE_AGAIN_MS);
    expect(agent.nominated).toBe(relay);
    expect(news.map(({ kind }) => kind)).toEqual(['moved', 'returned']);
    expect(refreshes).toEqual([]);
    expect(waiting).toEqual([]);
});

test('one lost answer neither sends it back nor gives the relay away on that answer', async () => {
    const direct = route('srflx', DIRECT, working);
    const { agent, refreshes, pass } = connection([route('relay', RELAY, working), direct]);
    await pass(HOLD_MS - PROBE_EVERY_MS);
    direct.protocol.request = () => Promise.reject(new Error('timeout'));
    await pass(PROBE_EVERY_MS);
    expect(agent.nominated).toBe(direct);
    expect(refreshes).toEqual([]);

    direct.protocol.request = async () => undefined;
    await pass(PROBE_AGAIN_MS);
    await turnOver();
    expect(refreshes).toEqual(['refresh 0', 'closed']);
});

test('without a direct route that works it stays on the relay and says what it tried', async () => {
    const relay = route('relay', RELAY, working);
    const { agent, refreshes, news, pass, waiting } = connection([relay, route('srflx', DIRECT, { requestsReceived: 2 }), route('host', ['10.0.0.4', 1])]);
    await pass(TRY_FOR_MS);
    expect(agent.nominated).toBe(relay);
    expect(news).toEqual([{ kind: 'stayed', tried: 2, heard: 1 }]);
    expect(refreshes).toEqual([]);
    expect(waiting).toEqual([]);
});

test('a connection that ended is left alone', async () => {
    const { stop, waiting } = connection([route('relay', RELAY, working), route('srflx', DIRECT)]);
    stop();
    expect(waiting).toEqual([]);
});

test('a peer of a shape this does not know stays on the route it took', () => {
    for (const shape of [{}, { iceTransports: [] }, { iceTransports: [{ connection: {} }] }]) {
        expect(() => preferDirect(shape as unknown as RTCPeerConnection)()).not.toThrow();
    }
});
