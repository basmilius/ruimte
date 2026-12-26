import { describe, expect, test } from 'bun:test';
import type { ChatStatuses } from '@adecore/agents-react/state';
import type { AgentInfo, AgentRequest, ChatInfo } from '@ruimte/contracts';
import { endpointKey } from '@/state/keys';
import type { SessionsByKey, StatusOf } from '@/state/sessions';
import { compareWaits, nextWaiting, nextWaitingSince, oldestWaitingFirst, waitDetailsOf, type Waiting } from './waiting';

const ENDPOINT = 'local';

function key(nodeId: string): string {
    return endpointKey(ENDPOINT, nodeId);
}

function request(createdAt: number): AgentRequest {
    return { id: `request-${createdAt}`, source: 'hook', kind: 'approval', toolName: 'Bash', title: null, text: 'bun test', createdAt };
}

function agent(status: AgentInfo['status'], updatedAt: number, requests?: AgentRequest[]): AgentInfo {
    return { kind: 'claude', agentSessionId: 'session', transcriptPath: null, status, live: true, updatedAt, ...(requests ? { requests } : {}) };
}

function chat(createdAts: number[]): ChatStatuses[string] {
    const requests = createdAts.map((createdAt) => ({ requestId: `r${createdAt}`, itemId: `i${createdAt}`, kind: 'approval', createdAt }));
    return { info: { status: 'needs-you', ...(requests.length > 0 ? { requests } : {}) } as unknown as ChatInfo };
}

describe('when a terminal started waiting', () => {
    test('is its first sighting, not the later hooks of the same prompt', () => {
        const first = nextWaitingSince({ [key('api')]: { attached: true, agent: agent('needs-you', 100) } }, new Map());
        expect(first.get(key('api'))).toBe(100);
        const later = nextWaitingSince({ [key('api')]: { attached: true, agent: agent('needs-you', 250) } }, first);
        expect(later).toBe(first);
    });

    test('is forgotten once it runs again, so the next wait is dated anew', () => {
        const waiting = nextWaitingSince({ [key('api')]: { attached: true, agent: agent('needs-you', 100) } }, new Map());
        const running = nextWaitingSince({ [key('api')]: { attached: true, agent: agent('running', 200) } }, waiting);
        expect(running.has(key('api'))).toBe(false);
        expect(nextWaitingSince({ [key('api')]: { attached: true, agent: agent('needs-you', 300) } }, running).get(key('api'))).toBe(300);
    });

    test('a known terminal in the newly opened view keeps its date until live statuses arrive, then releases it when neither source retains it', () => {
        const background = nextWaitingSince({}, new Map(), new Map([[key('api'), 100]]));
        const opening = nextWaitingSince({}, background, new Map(), new Set([key('api')]));
        expect(opening.get(key('api'))).toBe(100);
        const loaded = nextWaitingSince({ [key('api')]: { attached: true, agent: agent('needs-you', 250) } }, opening);
        expect(loaded.get(key('api'))).toBe(100);
        expect(nextWaitingSince({}, loaded).has(key('api'))).toBe(false);
    });
});

describe('what waits on a person, oldest first', () => {
    const sessions: SessionsByKey = {
        [key('api')]: { attached: true, agent: agent('needs-you', 900) },
        [key('ios')]: { attached: true, agent: agent('needs-you', 900, [request(400), request(200)]) }
    };
    const chats: ChatStatuses = { [key('docs')]: chat([300]), [key('old')]: chat([]) };
    const nodes: StatusOf[] = [
        { id: 'old', kind: 'chat' },
        { id: 'api', kind: 'terminal' },
        { id: 'docs', kind: 'chat' },
        { id: 'ios', kind: 'terminal' }
    ];

    test('dates a request by when it came, a bare wait by its first sighting, and puts what nothing dates last', () => {
        const order = oldestWaitingFirst(nodes, sessions, chats, new Map([[key('api'), 100]]), ENDPOINT, new Map());
        expect(order).toEqual([
            { id: 'api', since: 100 },
            { id: 'ios', since: 200 },
            { id: 'docs', since: 300 },
            { id: 'old', since: Infinity }
        ]);
    });

    test('dates a chat that waits on a card of Ruimte by the card', () => {
        const order = oldestWaitingFirst(nodes, sessions, chats, new Map([[key('api'), 100]]), ENDPOINT, new Map([[key('old'), 50]]));
        expect(order.map((entry) => entry.id)).toEqual(['old', 'api', 'ios', 'docs']);
    });

    test('invalid request dates stay unknown, including zero timestamps from older metadata', () => {
        expect(oldestWaitingFirst([{ id: 'docs', kind: 'chat' }], {}, { [key('docs')]: chat([0, -1, Infinity]) }, new Map(), ENDPOINT, new Map())).toEqual([
            { id: 'docs', since: Infinity }
        ]);
        expect(nextWaitingSince({ [key('api')]: { attached: false, agent: agent('needs-you', 0) } }, new Map()).get(key('api'))).toBe(Infinity);
    });
});

describe('what a wait asks first', () => {
    test('prefers an approval to an older question and keeps the original wait date', () => {
        const session = { attached: true, agent: agent('needs-you', 900, [{ ...request(100), kind: 'question' }, request(400), request(200)]) };
        const detail = waitDetailsOf({ id: 'api', kind: 'terminal' }, { [key('api')]: session }, {}, new Map(), ENDPOINT);

        expect(detail.kind).toBe('approval');
        expect(detail.since).toBe(100);
        expect(detail.ask).toEqual({ kind: 'command', tool: 'Bash', detail: 'bun test', more: 2 });
    });

    test('uses the first terminal sighting when no request is available and leaves an undated chat unknown', () => {
        const detail = waitDetailsOf(
            { id: 'api', kind: 'terminal' },
            { [key('api')]: { attached: true, agent: agent('needs-you', 900) } },
            {},
            new Map([[key('api'), 100]]),
            ENDPOINT
        );

        expect(detail).toEqual({ kind: 'waiting', since: 100, ask: null });
        expect(waitDetailsOf({ id: 'docs', kind: 'chat' }, {}, {}, new Map(), ENDPOINT)).toEqual({ kind: 'waiting', since: Infinity, ask: null });
    });

    test('reads a chat held by a card of Ruimte, such as a secret, as a question dated by the card', () => {
        const cards = new Map([[key('docs'), 300]]);

        expect(waitDetailsOf({ id: 'docs', kind: 'chat' }, {}, {}, new Map(), ENDPOINT, cards)).toEqual({ kind: 'question', since: 300, ask: null });
        expect(waitDetailsOf({ id: 'other', kind: 'chat' }, {}, {}, new Map(), ENDPOINT, cards).kind).toBe('waiting');
    });

    test('orders approval before question before an unspecified wait, with oldest-first ties and unknown dates last', () => {
        const input = [
            { id: 'unknown', kind: 'waiting' as const, since: Infinity },
            { id: 'question', kind: 'question' as const, since: 50 },
            { id: 'later', kind: 'approval' as const, since: 200 },
            { id: 'earlier', kind: 'approval' as const, since: 100 },
            { id: 'undated-approval', kind: 'approval' as const, since: Infinity }
        ];

        expect(input.sort(compareWaits).map((entry) => entry.id)).toEqual(['earlier', 'later', 'undated-approval', 'question', 'unknown']);
        expect(compareWaits(undefined, undefined)).toBe(0);
    });
});

describe('the next wait', () => {
    const order: Waiting[] = [
        { id: 'a', since: 100 },
        { id: 'b', since: 200 },
        { id: 'c', since: 300 }
    ];

    test('starts with the oldest and walks on, around to the start, and is nothing while nothing waits', () => {
        expect(nextWaiting(order, null)).toEqual(order[0]!);
        expect(nextWaiting(order, order[0]!)).toEqual(order[1]!);
        expect(nextWaiting(order, order[2]!)).toEqual(order[0]!);
        expect(nextWaiting([], order[0]!)).toBeNull();
    });

    test('goes on from where an answered one stood rather than back to the oldest', () => {
        expect(nextWaiting([order[0]!, order[2]!], order[1]!)).toEqual(order[2]!);
        expect(nextWaiting([order[0]!], order[1]!)).toEqual(order[0]!);
    });
});
