import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import { chatWaitAsk, sessionStatus, terminalWaitAsk, type WaitAsk } from '@ruimte/contracts';
import { create } from 'zustand';
import { groupAttention, useAttention } from '@/state/attention';
import { endpointKey, endpointOfNode } from '@/state/keys';
import { useProject } from '@/state/project';
import { useSessions, type SessionsByKey, type StatusOf } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { projectNodes, subscribeViewNodes } from '@/state/view-nodes';
import { currentEndpointId } from './current-endpoint';
import { waitDate } from './waiting-date';

/*
 * When each waiting terminal was first seen waiting, by session key. Its agent moves `updatedAt`
 * forward on every later hook of the same prompt, so only the first sighting dates the wait.
 */
export function nextWaitingSince(
    sessions: SessionsByKey,
    before: ReadonlyMap<string, number>,
    background: ReadonlyMap<string, number> = new Map(),
    retained: ReadonlySet<string> = new Set()
): ReadonlyMap<string, number> {
    const next = new Map([...background].map(([key, at]) => [key, Math.min(waitDate([], before.get(key)), waitDate([], at))]));

    for (const key of retained) {
        if (before.has(key) && sessions[key] === undefined) {
            next.set(key, Math.min(waitDate([], before.get(key)), next.get(key) ?? Infinity));
        }
    }

    for (const [key, session] of Object.entries(sessions)) {
        if (sessionStatus(session) === 'needs-you') {
            next.set(key, waitDate([], Math.min(waitDate([], before.get(key)), next.get(key) ?? Infinity), session.agent?.updatedAt));
        } else {
            next.delete(key);
        }
    }
    const same = next.size === before.size && [...next].every(([key, at]) => before.get(key) === at);
    return same ? before : next;
}

interface WaitingSinceStore {
    byKey: ReadonlyMap<string, number>;
}

export const useWaitingSince = create<WaitingSinceStore>(() => ({ byKey: new Map() }));

const backgroundWaitingSince = new Map<string, ReadonlyMap<string, number>>();

function updateWaitingSince(): void {
    const before = useWaitingSince.getState().byKey;
    const background = new Map([...backgroundWaitingSince.values()].flatMap((dates) => [...dates]));
    const endpointId = currentEndpointId();
    // A tab's reader can leave before its new live session list arrives; the current document keeps that observed date through the handoff.
    const retained = new Set(
        useProject.getState().current === null
            ? []
            : projectNodes()
                  .filter((node) => node.kind === 'terminal')
                  .map((node) => endpointKey(endpointOfNode(node, endpointId), node.id))
    );
    const next = nextWaitingSince(useSessions.getState().byKey, before, background, retained);

    if (next !== before) {
        useWaitingSince.setState({ byKey: next });
    }
}

/* Only existing background readers contribute dates; their last reader removes them. Live rows keep the same first sighting across a project switch. */
export function publishBackgroundWaitingSince(endpointId: string, dates: ReadonlyMap<string, number> | null): void {
    if (dates === null) {
        backgroundWaitingSince.delete(endpointId);
    } else {
        backgroundWaitingSince.set(endpointId, dates);
    }

    updateWaitingSince();
}

/* Before any canvas mounts, so a stack that reads the dates on a session change reads them already moved. */
export function startWaitingSinceWatch(): () => void {
    updateWaitingSince();
    const stops = [
        useSessions.subscribe(updateWaitingSince),
        subscribeViewNodes(updateWaitingSince),
        useProject.subscribe((state, before) => {
            if (state.currentEndpointId !== before.currentEndpointId || state.current?.projectId !== before.current?.projectId) {
                updateWaitingSince();
            }
        })
    ];

    return () => stops.forEach((stop) => stop());
}

export interface Waiting {
    id: string;
    /* On the machine's clock; `Infinity` when nothing dates the wait. */
    since: number;
}

export interface WaitDetails {
    kind: 'approval' | 'question' | 'waiting';
    since: number;
    ask: WaitAsk | null;
}

const WAIT_PRIORITY = { approval: 0, question: 1, waiting: 2 } as const;

const NO_CARDS: ReadonlyMap<string, number> = new Map();

// A request of a newer machine's kind still waits on a person, but on what this version cannot say.
function waitKindOf(request: { kind: string } | undefined): WaitDetails['kind'] {
    return request?.kind === 'approval' || request?.kind === 'question' ? request.kind : 'waiting';
}

function requestsByPriority<Request extends { kind: string; createdAt: number }>(requests: readonly Request[]): Request[] {
    return [...requests].sort((before, next) => WAIT_PRIORITY[waitKindOf(before)] - WAIT_PRIORITY[waitKindOf(next)] || before.createdAt - next.createdAt);
}

/* The request that blocks progress comes before a question, while the session's age still dates its earliest wait. */
export function waitDetailsOf(
    node: StatusOf,
    sessions: SessionsByKey,
    chats: ChatStatuses,
    since: ReadonlyMap<string, number>,
    endpointId: string,
    cards: ReadonlyMap<string, number> = NO_CARDS
): WaitDetails {
    const key = endpointKey(endpointOfNode(node, endpointId), node.id);
    const at = waitedSince(node, sessions, chats, since, endpointId);

    if (node.kind === 'chat' || node.kind === 'design') {
        const requests = requestsByPriority(chats[key]?.info.requests ?? []);
        const card = cards.get(key);

        // A card of Ruimte's own asks the person something, as a question of the CLI does.
        if (requests.length === 0 && card !== undefined) {
            return { kind: 'question', since: Math.min(at, card), ask: null };
        }

        return { kind: waitKindOf(requests[0]), since: at, ask: chatWaitAsk(requests) };
    }

    const requests = requestsByPriority(sessions[key]?.agent?.requests ?? []);

    return { kind: waitKindOf(requests[0]), since: at, ask: terminalWaitAsk(requests) };
}

/* The oldest wait first. Not a subtraction, since a wait nothing dates is `Infinity` and two of those are equal. */
export function compareSince(before: number, next: number): number {
    return before === next ? 0 : before < next ? -1 : 1;
}

export function compareWaits(before?: Pick<WaitDetails, 'kind' | 'since'>, next?: Pick<WaitDetails, 'kind' | 'since'>): number {
    const priority = WAIT_PRIORITY[before?.kind ?? 'waiting'] - WAIT_PRIORITY[next?.kind ?? 'waiting'];

    return priority || compareSince(before?.since ?? Infinity, next?.since ?? Infinity);
}

/* When a node started waiting on a person: its oldest open request, else when a terminal was first seen waiting. */
function waitedSince(node: StatusOf, sessions: SessionsByKey, chats: ChatStatuses, since: ReadonlyMap<string, number>, endpointId: string): number {
    const key = endpointKey(endpointOfNode(node, endpointId), node.id);
    if (node.kind === 'chat' || node.kind === 'design') {
        return waitDate(chats[key]?.info.requests);
    }
    if (node.kind !== 'terminal') {
        return Infinity;
    }
    const agent = sessions[key]?.agent;
    return waitDate(agent?.requests, since.get(key), agent?.updatedAt);
}

/* The nodes that wait on a person, the one that waited longest first; a wait nothing dates comes last, in project order. */
export function oldestWaitingFirst(
    waiting: readonly StatusOf[],
    sessions: SessionsByKey,
    chats: ChatStatuses,
    since: ReadonlyMap<string, number>,
    endpointId: string,
    cards: ReadonlyMap<string, number>
): Waiting[] {
    return waiting
        .map((node) => ({ id: node.id, since: waitDetailsOf(node, sessions, chats, since, endpointId, cards).since }))
        .sort((before, next) => compareSince(before.since, next.since));
}

/* What waits on a person in the open project now, oldest first. A snoozed node waits too, but was put aside, so it is left out as every count leaves it out. */
export function projectWaiting(cards: ReadonlyMap<string, number>): Waiting[] {
    const nodes = projectNodes();
    const endpointId = currentEndpointId();
    const sessions = useSessions.getState().byKey;
    const chats = useChats.getState().statusByKey;
    const { needsYou } = groupAttention(
        nodes,
        sessions,
        chats,
        endpointId,
        useAttention.getState().unseen,
        useSnoozes.getState().byKey,
        useTasks.getState().byEndpoint
    );
    const ids = new Set(needsYou);
    return oldestWaitingFirst(
        nodes.filter((node) => ids.has(node.id)),
        sessions,
        chats,
        useWaitingSince.getState().byKey,
        endpointId,
        cards
    );
}

/*
 * The wait after the one visited last, so pressing again walks on. Once that one is answered and left the
 * list, the walk goes on from where it stood rather than back to the start.
 */
export function nextWaiting<T extends Waiting>(order: readonly T[], last: Waiting | null): T | null {
    if (order.length === 0) {
        return null;
    }
    if (last === null) {
        return order[0]!;
    }
    const at = order.findIndex((entry) => entry.id === last.id);
    if (at !== -1) {
        return order[(at + 1) % order.length]!;
    }
    return order.find((entry) => entry.since >= last.since) ?? order[0]!;
}
