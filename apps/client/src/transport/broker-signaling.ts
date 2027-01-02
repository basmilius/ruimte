import { messageOf } from '@adecore/ui';
import {
    BrokerPeer,
    brokerHostOf,
    signedByMachine,
    type BrokerError,
    type IceServer,
    type BrokerRateLimited,
    type BrokerRelayed,
    type Signal,
    type SignalAccess,
    type SignalEnvelope
} from '@ruimte/pulsar';
import i18next from 'i18next';
import type { ClientKey } from '@/endpoint/client-key';
import { fireAndForget } from '../transport-api/transport';
import { systemClock, type RaceClock } from './route-race';
import { closeQuietly, withAccess, type Signaling, type SignalingEvents, type SignalingOpener } from './signaling';

/*
 * How long a socket nobody uses stays open. Longer than the pause between two attempts at a machine that just
 * dropped (at most 10 s, and a second for its doors), so retrying it does not announce the key every time: the
 * broker allows ten announcements at once and one per 6 s after that, for all machines of this client together.
 * Attempts further apart than this announce again, at most four times a minute however many machines are away.
 */
export const BROKER_IDLE_MS = 15_000;

/* How long a socket that sat idle has to answer. The network may have changed under it without a close. */
export const BROKER_REUSE_ANSWER_MS = 3_000;

interface Member {
    ready(iceServers: IceServer[]): void;
    relayed(frame: BrokerRelayed): void;
    refused(frame: BrokerError | BrokerRateLimited): void;
    delivered(id: string): void;
    /* The broker dropped a frame of somebody on this socket for the pace of the whole address, without saying whose. */
    dropped(reason: string): void;
    lost(reason: string): void;
}

interface Shared {
    socket: WebSocket;
    peer: BrokerPeer;
    members: Set<Member>;
    /* Attempts that may still join; the socket waits for them without signing in. */
    warming: number;
    /* Lets the socket answer the broker's challenge. */
    signIn(): void;
    /* What the broker handed out for this key, once it answered `ice`; null while the question is out. */
    ice: { servers: IceServer[]; expiresAt: number | null } | null;
    iceRequestId: string | null;
    /* False once the broker refused to hand out servers, since the next attempt has to ask again. */
    reusable: boolean;
    /* The network changed since it opened, so it serves whoever is on it and nobody after them. */
    stale: boolean;
    closed: boolean;
    /* Until when the socket waits for another attempt; null while one is on it. */
    idleUntil: number | null;
    /* True from the moment an idle socket is used again until the broker says something on it. */
    unproven: boolean;
    cancelTimer: (() => void) | null;
    lose(reason: string): void;
}

interface BrokerMembership {
    relay(to: string, envelope: SignalEnvelope): Promise<string | null>;
    leave(): void;
}

function secondsOf(ms: number): number {
    return Math.max(1, Math.ceil(ms / 1000));
}

/*
 * One socket per broker for every attempt this page makes at once. This client signs in with one key
 * for every machine and in every window, and the broker counts announcements per key and keeps eight
 * sockets of a client's key, so a socket per attempt would run through both. Other windows have their
 * own, and a signal for one reaches them all; an attempt takes only what carries its connection id.
 * The socket closes `BROKER_IDLE_MS` after the last attempt left it.
 */
export class BrokerSockets {
    private readonly open = new Map<string, Shared>();
    private readonly createSocket: (url: string) => WebSocket;
    private readonly after: RaceClock['after'];

    constructor(createSocket: (url: string) => WebSocket = (url) => new WebSocket(url), after: RaceClock['after'] = systemClock.after) {
        this.createSocket = createSocket;
        this.after = after;
    }

    join(url: string, key: ClientKey, member: Member): BrokerMembership {
        const id = `${url} ${key.publicKey}`;
        const joined = this.reuse(id) ?? this.connect(id, url, key);
        if (joined) {
            joined.members.add(member);
            joined.signIn();
            if (joined.peer.isReady) {
                if (joined.ice !== null && (joined.ice.expiresAt === null || joined.ice.expiresAt > Date.now())) {
                    const servers = joined.ice.servers;
                    queueMicrotask(() => member.ready(servers));
                } else if (joined.iceRequestId === null) {
                    // Credentials that lapsed while the socket stayed open are asked for again; the member waits for the answer.
                    joined.iceRequestId = joined.peer.ice();
                    this.awaitAnswer(url, joined);
                }
            }
        } else {
            queueMicrotask(() => member.lost(i18next.t('machines:broker.badUrl', { url })));
        }
        return {
            relay: (to, envelope) => {
                if (!joined) {
                    return Promise.resolve(null);
                }
                this.awaitAnswer(url, joined);
                return joined.peer.relay(to, envelope);
            },
            leave: () => {
                if (!joined || !joined.members.delete(member) || joined.members.size > 0) {
                    return;
                }
                this.rest(id, joined);
            }
        };
    }

    /* Opens the socket an attempt may need soon, up to the broker's challenge. Answers what lets go of it. */
    warm(url: string, key: ClientKey): () => void {
        const id = `${url} ${key.publicKey}`;
        const open = this.open.get(id);

        // One that is signed in waits out its own time, and one that is stale is replaced by whoever joins.
        if (open !== undefined && open.warming === 0) {
            return () => undefined;
        }

        const shared = open ?? this.connect(id, url, key);

        if (shared === null) {
            return () => undefined;
        }

        shared.warming += 1;
        let held = true;

        return () => {
            if (!held) {
                return;
            }

            held = false;
            shared.warming -= 1;

            if (shared.warming === 0 && shared.members.size === 0 && shared.idleUntil === null && !shared.closed) {
                this.drop(id, shared);
            }
        };
    }

    /* A socket opened on the network before this one most likely leads nowhere, which a new attempt would wait seconds to find out. */
    networkChanged(): void {
        for (const [id, shared] of [...this.open]) {
            if (shared.idleUntil !== null) {
                this.drop(id, shared);
            } else {
                shared.stale = true;
            }
        }
    }

    /* The open socket, unless it idled past its time: a laptop that slept stops the timer, not the clock. */
    private reuse(id: string): Shared | null {
        const shared = this.open.get(id);
        if (!shared || shared.stale) {
            return null;
        }
        if (shared.idleUntil === null) {
            return shared;
        }
        if (shared.idleUntil <= Date.now()) {
            this.drop(id, shared);
            return null;
        }
        shared.cancelTimer?.();
        shared.cancelTimer = null;
        shared.idleUntil = null;
        shared.unproven = true;
        return shared;
    }

    private rest(id: string, shared: Shared): void {
        if (shared.closed) {
            return;
        }
        if (shared.stale || !shared.peer.isReady || shared.ice === null || !shared.reusable || shared.unproven) {
            this.drop(id, shared);
            return;
        }
        shared.idleUntil = Date.now() + BROKER_IDLE_MS;
        shared.cancelTimer = this.after(BROKER_IDLE_MS, () => this.drop(id, shared));
    }

    private awaitAnswer(url: string, shared: Shared): void {
        if (shared.unproven && shared.cancelTimer === null) {
            shared.cancelTimer = this.after(BROKER_REUSE_ANSWER_MS, () => shared.lose(i18next.t('machines:broker.unreachable', { host: brokerHostOf(url) })));
        }
    }

    private connect(id: string, url: string, key: ClientKey): Shared | null {
        const host = brokerHostOf(url);
        let socket: WebSocket;
        try {
            socket = this.createSocket(url);
        } catch {
            return null;
        }
        const members = new Set<Member>();
        const wanted = Promise.withResolvers<void>();
        const settleIce = (servers: IceServer[], expiresAt: number | null): void => {
            shared.ice = { servers, expiresAt };
            shared.iceRequestId = null;
            for (const member of [...members]) {
                member.ready(servers);
            }
        };
        const lose = (reason: string): void => {
            if (shared.closed) {
                return;
            }
            this.drop(id, shared);
            for (const member of [...members]) {
                member.lost(reason);
            }
        };
        const peer = new BrokerPeer({
            role: 'client',
            publicKey: key.publicKey,
            host,
            sign: async (message) => {
                await wanted.promise;

                return key.sign(message);
            },
            send: (frame) => socket.send(frame),
            events: {
                // Signals wait for the ICE servers, since the offer is gathered with them, and asking this early saves a round trip.
                proved: () => {
                    shared.iceRequestId = peer.ice();
                },
                ready: () => undefined,
                ice: (frame) => {
                    if (frame.id === shared.iceRequestId) {
                        shared.reusable = true;
                        settleIce(frame.servers, frame.expiresAt);
                    }
                },
                relayed: (frame) => {
                    for (const member of [...members]) {
                        member.relayed(frame);
                    }
                },
                refused: (frame) => {
                    if (frame.id !== undefined && frame.id === shared.iceRequestId) {
                        // A broker that could not hand out servers still signals; the attempt goes on with STUN alone.
                        shared.reusable = false;
                        settleIce([], null);
                        return;
                    }
                    if (frame.id !== undefined) {
                        for (const member of [...members]) {
                            member.refused(frame);
                        }
                        return;
                    }
                    if (frame.type === 'rate-limited') {
                        const reason = i18next.t('machines:broker.limited', { host, seconds: secondsOf(frame.retryAfterMs) });
                        if (!peer.isReady) {
                            lose(reason);
                            return;
                        }
                        // The dropped frame may have been the question for ICE servers, so whoever needs them next asks again.
                        shared.iceRequestId = null;
                        for (const member of [...members]) {
                            member.dropped(reason);
                        }
                        return;
                    }
                    // Any other refusal without an id is about the socket, which is then no use to anybody on it.
                    lose(i18next.t('machines:broker.refusedClient', { host, reason: frame.message }));
                },
                delivered: (id) => {
                    for (const member of [...members]) {
                        member.delivered(id);
                    }
                },
                failed: (reason) => lose(reason)
            }
        });
        const shared: Shared = {
            socket,
            peer,
            members,
            warming: 0,
            signIn: wanted.resolve,
            ice: null,
            iceRequestId: null,
            reusable: true,
            stale: false,
            closed: false,
            idleUntil: null,
            unproven: false,
            cancelTimer: null,
            lose
        };
        this.open.set(id, shared);
        socket.onopen = () => peer.start();
        socket.onmessage = (message) => {
            if (shared.unproven) {
                shared.unproven = false;
                shared.cancelTimer?.();
                shared.cancelTimer = null;
            }
            void peer.receive(String(message.data));
        };
        socket.onclose = () => lose(i18next.t('machines:broker.unreachable', { host }));
        socket.onerror = () => {};
        return shared;
    }

    private drop(id: string, shared: Shared): void {
        shared.closed = true;
        if (this.open.get(id) === shared) {
            this.open.delete(id);
        }
        shared.cancelTimer?.();
        shared.cancelTimer = null;
        closeQuietly(shared.socket);
    }
}

export const brokerSockets = new BrokerSockets();

interface BrokerSignalingOptions {
    brokerUrl: string;
    /* The machine's key this row pinned from the account list. A signal is believed only from this key. */
    machineKey: string;
    key(): Promise<ClientKey | null>;
    verify(publicKey: string, message: string, signature: string): Promise<boolean>;
    /* See `withAccess`. */
    access?(key: ClientKey): Promise<SignalAccess>;
    sockets?: BrokerSockets;
}

/*
 * The signals over the broker, for a machine this client cannot reach at its own address. The client
 * announces its own key, signs the offer for the machine's key, and believes an answer only when the
 * machine's pinned key signed it for this client, so a broker that swaps a fingerprint is caught
 * here as well as in the channel's handshake.
 */
export function brokerSignaling(options: BrokerSignalingOptions): SignalingOpener {
    const sockets = options.sockets ?? brokerSockets;

    const warm = (): (() => void) => {
        let released = false;
        let release: (() => void) | null = null;

        // An attempt that goes on over the broker says itself what is wrong with the key.
        void fireAndForget(
            'Opening the broker socket early',
            options.key().then((key) => {
                if (key !== null && !released) {
                    release = sockets.warm(options.brokerUrl, key);
                }
            })
        );

        return () => {
            released = true;
            release?.();
        };
    };

    const open = (connectionId: string, events: SignalingEvents): Signaling => {
        const host = brokerHostOf(options.brokerUrl);
        // Only offers: a refused candidate costs the attempt one route, and it may well open over another.
        const offerIds = new Set<string>();
        let membership: BrokerMembership | null = null;
        let signer: ClientKey | null = null;
        let closed = false;
        let withdrawing = 0;
        // Whether this attempt waits on a frame the broker may have dropped: the question for ICE servers, then its offer.
        let unconfirmed = true;

        const leave = (): void => {
            membership?.leave();
            membership = null;
        };

        const fail = (reason: string, absent = false): void => {
            if (closed) {
                return;
            }
            closed = true;
            leave();
            events.fail(reason, absent);
        };

        const relay = async (signal: Signal): Promise<void> => {
            const ready = await withAccess(signal, signer, options.access, fail);

            // Once the attempt is over, only the word that it is still matters to the machine.
            if (ready === null || (closed && ready.kind !== 'close')) {
                return;
            }

            const id = (await membership?.relay(options.machineKey, { connectionId, signal: ready })) ?? null;

            if (id !== null && ready.kind === 'offer') {
                offerIds.add(id);
                unconfirmed = true;
            }
        };

        const accept = async (frame: BrokerRelayed, clientKey: string): Promise<void> => {
            if (frame.from !== options.machineKey || frame.envelope.connectionId !== connectionId) {
                return;
            }
            if (!(await signedByMachine(options.verify, options.machineKey, clientKey, frame.envelope, frame.signature))) {
                fail(i18next.t('machines:direct.unsignedSignal'));
                return;
            }
            if (!closed) {
                unconfirmed = false;
                events.signal(frame.envelope.signal);
            }
        };

        void options
            .key()
            .then((key) => {
                if (closed) {
                    return;
                }
                if (key === null) {
                    fail(i18next.t('machines:direct.noKeyOverBroker'));
                    return;
                }
                signer = key;
                membership = sockets.join(options.brokerUrl, key, {
                    ready: (iceServers) => {
                        if (!closed) {
                            unconfirmed = false;
                            events.ready(iceServers);
                        }
                    },
                    relayed: (frame) => void accept(frame, key.publicKey),
                    refused: (frame) => {
                        if (frame.id === undefined || !offerIds.has(frame.id)) {
                            return;
                        }
                        if (frame.type === 'rate-limited') {
                            fail(i18next.t('machines:broker.limited', { host, seconds: secondsOf(frame.retryAfterMs) }));
                            return;
                        }
                        if (frame.code === 'not-connected') {
                            fail(i18next.t('machines:broker.machineAbsent', { host }), true);
                            return;
                        }
                        fail(i18next.t('machines:broker.refusedSignal', { host, reason: frame.message }));
                    },
                    delivered: (id) => {
                        if (offerIds.has(id)) {
                            unconfirmed = false;
                        }
                    },
                    dropped: (reason) => {
                        if (unconfirmed) {
                            fail(reason);
                        }
                    },
                    lost: (reason) => fail(reason)
                });
            })
            .catch((e: unknown) => fail(i18next.t('machines:broker.signInFailed', { reason: messageOf(e) })));

        return {
            send: (signal) => {
                // An offer may wait long for its statement, and nobody waits for it once the attempt is over.
                if (signal.kind !== 'close') {
                    void relay(signal);
                    return;
                }
                withdrawing += 1;
                void relay(signal).finally(() => {
                    withdrawing -= 1;

                    if (closed && withdrawing === 0) {
                        leave();
                    }
                });
            },
            // Signing takes a moment, and the word that an offer is withdrawn still has to leave.
            close: () => {
                closed = true;

                if (withdrawing === 0) {
                    leave();
                }
            }
        };
    };

    return Object.assign(open, { warm });
}
