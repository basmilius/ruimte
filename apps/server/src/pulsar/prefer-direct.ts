import type { CandidatePairState, Message, RTCPeerConnection } from 'werift';
import { bestEffort } from '../best-effort.ts';
import { realTimers, type Timers } from '../timers.ts';
import { releaseRelays } from './relay-release.ts';

export const TRY_EVERY_MS = 500;

/* How long a connection on a relay keeps trying its direct routes. A client stops checking a route that never answered after about as long. */
export const TRY_FOR_MS = 15_000;

export const PROBE_EVERY_MS = 2_000;

/* The wait after a probe nobody answered, shorter so a dead route shows within seconds. */
export const PROBE_AGAIN_MS = 500;

/* How long a direct route has to keep answering before the place on the relay goes. */
export const HOLD_MS = 30_000;

/* A client gives a silent connection up after some 12 seconds (`ChannelLiveness`), so the way back to the relay has to be quicker. */
export const MISSES_BEFORE_RETURN = 3;

const PROBE_TIMEOUT_MS = 1_000;

// The enum itself would load werift with the module; a test holds this against it.
export const SUCCEEDED: CandidatePairState = 3;

interface Route {
    readonly protocol: {
        request(
            request: Message,
            address: readonly [string, number],
            integrityKey: Buffer,
            options: { retransmissions: number; responseTimeout: number }
        ): Promise<unknown>;
    };
    readonly localCandidate: { type: string };
    readonly remoteCandidate: { type: string };
    readonly remoteAddr: readonly [string, number];
    readonly state: CandidatePairState;
    /* The client asked for this route with USE-CANDIDATE. */
    readonly remoteNominated: boolean;
    readonly requestsReceived: number;
}

/* What this reads and drives of werift's ICE agent, most of it private there. */
interface IceAgent {
    nominated?: Route;
    readonly checkList: readonly Route[];
    readonly remoteCandidates: ReadonlyArray<{ type: string; host: string; port: number }>;
    readonly iceControlling: boolean;
    readonly localUsername: string;
    readonly remoteUsername: string;
    readonly remotePassword: string;
    checkStart(route: Route): { awaitable: Promise<unknown> };
    queryConsent(): void;
    buildRequest(options: {
        nominate: boolean;
        localUsername: string;
        remoteUsername: string;
        iceControlling: boolean;
        localCandidate: Route['localCandidate'];
    }): Message;
}

export type RouteChange =
    | { kind: 'moved'; afterMs: number }
    | { kind: 'returned' }
    /* Still on a relay when the tries ran out: the direct routes there were, and how many the client was heard on. */
    | { kind: 'stayed'; tried: number; heard: number }
    | { kind: 'released' };

interface PreferDirectOptions {
    told?(change: RouteChange): void;
    timers?: Timers;
}

/* Another shape after an update of werift leaves the connection on the route it took. */
function iceAgentOf(peer: RTCPeerConnection): IceAgent | null {
    const agent = peer.iceTransports?.[0]?.connection as unknown as Partial<IceAgent> | undefined;

    if (
        !Array.isArray(agent?.checkList) ||
        !Array.isArray(agent.remoteCandidates) ||
        typeof agent.checkStart !== 'function' ||
        typeof agent.queryConsent !== 'function' ||
        typeof agent.buildRequest !== 'function'
    ) {
        return null;
    }

    return agent as IceAgent;
}

/* How far the search for a route got: the routes there were to try, and how many of them the client was heard on. */
export function routeSearch(peer: RTCPeerConnection): { tried: number; heard: number } | null {
    const agent = iceAgentOf(peer);

    if (agent === null) {
        return null;
    }

    return { tried: agent.checkList.length, heard: agent.checkList.filter((route) => route.requestsReceived > 0).length };
}

/* A check from a client's relay can arrive before the client named that relay, and then reads as an address of its own. */
function isRelayed(agent: IceAgent, { localCandidate, remoteCandidate, remoteAddr: [host, port] }: Route): boolean {
    return (
        localCandidate.type === 'relay' ||
        remoteCandidate.type === 'relay' ||
        agent.remoteCandidates.some((candidate) => candidate.type === 'relay' && candidate.host === host && candidate.port === port)
    );
}

async function answers(agent: IceAgent, { protocol, localCandidate, remoteAddr }: Route): Promise<boolean> {
    const { localUsername, remoteUsername, remotePassword, iceControlling } = agent;
    const request = agent.buildRequest({ nominate: false, localUsername, remoteUsername, iceControlling, localCandidate });

    return protocol.request(request, remoteAddr, Buffer.from(remotePassword, 'utf8'), { retransmissions: 0, responseTimeout: PROBE_TIMEOUT_MS }).then(
        () => true,
        () => false
    );
}

/*
 * Moves an open connection off a relay once a direct route works. werift follows a client that asks for a better route,
 * but checks no route that had no turn before the first one answered, so a relay that is a moment faster could carry everything.
 *
 * The relay stays at hand until the direct route has held for `HOLD_MS`. Then this end gives its place there back, also
 * for a connection that was direct from the start. Answers how to stop, for when the connection ends.
 */
export function preferDirect(peer: RTCPeerConnection, { told = () => undefined, timers = realTimers }: PreferDirectOptions = {}): () => void {
    const found = iceAgentOf(peer);

    if (found === null) {
        return () => undefined;
    }

    const agent = found;
    const checking = new Set<Route>();
    let stopped = false;
    let relay: Route | null = null;
    let cancel = (): void => undefined;
    /* How long this has looked for a direct route, while it waits for its next try. */
    let searchingMs: number | null = null;

    const next = (run: () => void, ms: number): void => {
        cancel = timers.set(run, ms);
    };

    const sendOver = (route: Route): void => {
        agent.nominated = route;
        agent.queryConsent();
    };

    // The checks werift had under way ended with the first route that answered, and some never began.
    const check = (route: Route): void => {
        if (checking.has(route)) {
            return;
        }

        checking.add(route);
        void bestEffort('checking a direct route', agent.checkStart(route).awaitable).finally(() => {
            checking.delete(route);

            if (route.state === SUCCEEDED && searchingMs !== null && !stopped) {
                cancel();
                attempt(searchingMs);
            }
        });
    };

    const hold = (relayed: Route | null, heldMs = 0, misses = 0): void => {
        const waitMs = misses > 0 ? PROBE_AGAIN_MS : PROBE_EVERY_MS;

        next(() => {
            const route = agent.nominated;

            if (route === undefined) {
                return;
            }

            if (isRelayed(agent, route)) {
                if (relayed === null) {
                    // The client named this address as its relay only after the connection opened on it.
                    attempt(0);
                } else {
                    // werift noticed the silence first.
                    told({ kind: 'returned' });
                }

                return;
            }

            void answers(agent, route).then((answered) => {
                if (stopped) {
                    return;
                }

                if (agent.nominated !== route) {
                    hold(relayed);

                    return;
                }

                const missed = answered ? 0 : misses + 1;
                const held = heldMs + waitMs;

                if (missed >= MISSES_BEFORE_RETURN) {
                    if (relayed !== null) {
                        sendOver(relayed);
                        told({ kind: 'returned' });
                    }

                    return;
                }

                if (answered && held >= HOLD_MS) {
                    void releaseRelays(peer, timers).then((released) => {
                        if (released > 0 && !stopped) {
                            told({ kind: 'released' });
                        }
                    });

                    return;
                }

                hold(relayed, held, missed);
            });
        }, waitMs);
    };

    const attempt = (triedMs: number): void => {
        searchingMs = null;
        const current = agent.nominated;

        if (current === undefined) {
            return;
        }

        if (!isRelayed(agent, current)) {
            if (relay !== null) {
                told({ kind: 'moved', afterMs: triedMs });
            }

            hold(relay);

            return;
        }

        relay = current;

        const direct = agent.checkList.filter((route) => !isRelayed(agent, route));
        // The controlling end chooses; the other one follows what it asked for.
        const working = direct.find((route) => route.state === SUCCEEDED && (agent.iceControlling || route.remoteNominated));

        if (working !== undefined) {
            sendOver(working);
            told({ kind: 'moved', afterMs: triedMs });
            hold(current);

            return;
        }

        if (triedMs >= TRY_FOR_MS) {
            told({ kind: 'stayed', tried: direct.length, heard: direct.filter((route) => route.requestsReceived > 0).length });

            return;
        }

        direct.filter((route) => route.state !== SUCCEEDED).forEach(check);
        searchingMs = triedMs;
        next(() => attempt(triedMs + TRY_EVERY_MS), TRY_EVERY_MS);
    };

    attempt(0);

    return () => {
        stopped = true;
        cancel();
    };
}
