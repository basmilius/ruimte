import { expect, test } from 'bun:test';
import { CandidatePairState, Connection, type RTCPeerConnection } from 'werift';
import { turnOver } from '../testing/settle.ts';
import { checkWhenHeard, IN_PROGRESS } from './triggered-checks.ts';

interface FakeCheck {
    awaitable: Promise<void>;
    resolve(): void;
    stopped: boolean;
}

interface FakeRoute {
    state: CandidatePairState;
    requestsReceived: number;
    handle?: FakeCheck;
}

function check(): FakeCheck {
    const { promise, resolve } = Promise.withResolvers<void>();
    const started: FakeCheck = {
        awaitable: promise,
        stopped: false,
        resolve: () => {
            started.stopped = true;
            resolve();
        }
    };

    return started;
}

/* An agent that answers a check as werift does: it starts one of its own only on a route that has none under way. */
function agentWith(route: FakeRoute) {
    const started: FakeCheck[] = [];
    const agent = {
        checkList: [route],
        checkStart: (checked: FakeRoute) => {
            checked.state = CandidatePairState.IN_PROGRESS;
            started.push(check());

            return started.at(-1)!;
        },
        checkIncoming: () => {
            route.requestsReceived += 1;

            if (route.state === CandidatePairState.WAITING) {
                route.handle = agent.checkStart(route);
            }
        }
    };
    checkWhenHeard({ iceTransports: [{ connection: agent }] } as unknown as RTCPeerConnection);

    return { agent, started };
}

test('a route the other end is heard on is checked again at once, and only the first time', () => {
    const { agent, started } = agentWith({ state: CandidatePairState.IN_PROGRESS, requestsReceived: 0, handle: check() });

    agent.checkIncoming();
    expect(started).toHaveLength(1);

    agent.checkIncoming();
    expect(started).toHaveLength(1);
});

test('a route without a check under way gets the one werift starts and no second', () => {
    const { agent, started } = agentWith({ state: CandidatePairState.WAITING, requestsReceived: 0 });

    agent.checkIncoming();
    expect(started).toHaveLength(1);
});

test('the first check to end stops the other', async () => {
    const first = check();
    const { agent, started } = agentWith({ state: CandidatePairState.IN_PROGRESS, requestsReceived: 0, handle: first });

    agent.checkIncoming();
    expect(first.stopped).toBe(false);

    started[0]!.resolve();
    await turnOver();
    expect(first.stopped).toBe(true);
});

test('werift still has what this drives', () => {
    expect(IN_PROGRESS).toBe(CandidatePairState.IN_PROGRESS);

    const agent = new Connection(false, {}) as unknown as Record<string, unknown>;
    expect(agent['checkList']).toBeArray();
    expect(agent['checkIncoming']).toBeFunction();
    expect(agent['checkStart']).toBeFunction();
});
