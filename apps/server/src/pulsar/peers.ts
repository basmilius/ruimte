import { isIPv6 } from 'node:net';
import { wait } from '@adecore/utils/async';
import {
    channelBinding,
    DIRECT_ATTEMPT_TIMEOUT_MS,
    DIRECT_BULK_CHANNEL_LABEL,
    DIRECT_CHANNEL_LABEL,
    DIRECT_STREAM_COMPRESSION,
    sdpFingerprints
} from '@ruimte/contracts';
import type { IceServer, SignalEnvelope } from '@ruimte/pulsar';
import type { RTCDataChannel, RTCPeerConnection } from 'werift';
import { bestEffort } from '../best-effort.ts';
import { errorText } from '../error-text.ts';
import type { Timers } from '../timers.ts';
import type { ClientAccess } from '../wire.ts';
import { readTheLine } from './congestion.ts';
import { directChannel, fromWerift, type DirectChannel } from './data-channel.ts';
import { preferDirect, routeSearch, type RouteChange } from './prefer-direct.ts';
import { closePeer } from './relay-release.ts';
import { checkWhenHeard } from './triggered-checks.ts';

// Attempts that have not opened their channel yet, over every caller together.
const MAX_OPEN_ATTEMPTS = 32;
const INITIAL_GATHER_MS = 250;

interface DirectPeersOptions {
    /* The STUN and TURN servers for one attempt, asked per offer because TURN credentials expire; empty gathers host candidates only. */
    iceServers(): IceServer[];
    // The UDP ports ICE binds, for a daemon behind a firewall or a container that publishes a range.
    portRange: [number, number] | null;
    // Addresses to announce as host candidates on top of the interfaces, such as the address a container is published on.
    hostAddresses: string[];
    /* The IPv6 addresses to offer, asked per offer because they change; null offers every one the machine has. */
    ipv6Routes(): Promise<string[] | null>;
    /* The handshake on a channel that just opened; null refuses it. */
    authenticate(channel: DirectChannel, binding: string, remoteAddress: string | null): Promise<ClientAccess | null>;
    open(channel: DirectChannel, access: ClientAccess): void;
    attemptTimeoutMs?: number;
    log?: Pick<Console, 'log' | 'warn'>;
    /* werift's peer connection unless a test says otherwise. */
    createPeer?(configuration: PeerConfiguration): RTCPeerConnection;
    /* The clock of the way to a direct route (`preferDirect`); the real one unless a test runs a faster one. */
    routeTimers?: Timers;
}

type PeerConfiguration = ConstructorParameters<typeof RTCPeerConnection>[0];

// Loaded on the first offer: werift weighs more on the boot than any other module, for a connection that may never come.
async function weriftPeer(): Promise<(configuration: PeerConfiguration) => RTCPeerConnection> {
    const { RTCPeerConnection: Peer } = await import('werift');
    return (configuration) => new Peer(configuration);
}

interface Attempt {
    peer: RTCPeerConnection;
    startedAt: number;
    answeredAt: number;
    // When ICE settled on a pair, after which only DTLS and SCTP are left before the channel opens.
    routedAt: number | null;
    offered: { ipv4: number; ipv6: number };
    timer: ReturnType<typeof setTimeout> | null;
    channel: DirectChannel | null;
    bulk: RTCDataChannel | null;
    // The DTLS fingerprints of the client, which stay the same when it looks for another route.
    fingerprints: string;
    /* The search for another route that runs now; a later offer waits for it. */
    rerouting: Promise<void>;
    /* Ends the search for a direct route, and the wait to give the relay back. */
    settleRoute(): void;
}

/*
 * The daemon's end of every direct connection. It answers offers and nothing else: the client is the
 * side that knows it wants a channel. A signal comes over a socket, the broker or the door on the local
 * network, and `receive` takes the function that sends the reply back the same way.
 */
export class DirectPeers {
    private readonly options: DirectPeersOptions;
    private readonly attempts = new Map<string, Attempt>();
    private readonly log: Pick<Console, 'log' | 'warn'>;

    constructor(options: DirectPeersOptions) {
        this.options = options;
        this.log = options.log ?? console;
    }

    receive(envelope: SignalEnvelope, reply: (envelope: SignalEnvelope) => void): void {
        const { connectionId, signal } = envelope;
        switch (signal.kind) {
            case 'offer':
                if (this.isOpen(connectionId)) {
                    this.reroute(connectionId, signal.sdp, reply);
                    return;
                }

                void this.answer(connectionId, signal.sdp, reply).catch((e) => {
                    this.log.warn('Answering a direct connection failed:', errorText(e));
                    this.end(connectionId, 'answering failed');
                });
                return;
            case 'candidate': {
                const attempt = this.attempts.get(connectionId);
                // An empty candidate only says the other side is done trickling; everything this side needs is already in.
                if (attempt && signal.candidate !== '') {
                    void bestEffort(
                        'attempt.peer.addIceCandidate',
                        attempt.peer.addIceCandidate({
                            candidate: signal.candidate,
                            sdpMid: signal.sdpMid ?? undefined,
                            sdpMLineIndex: signal.sdpMLineIndex ?? undefined
                        })
                    );
                }
                return;
            }
            case 'close':
                this.end(connectionId, `the client closed it${stalledAt(this.attempts.get(connectionId))}`);
                return;
            case 'answer':
                // This side never offers, so an answer belongs to nothing here.
                return;
        }
    }

    /* Whether this attempt became a connection, which its client may still offer another route for. */
    isOpen(connectionId: string): boolean {
        return this.attempts.get(connectionId)?.timer === null;
    }

    closeAll(): void {
        for (const connectionId of [...this.attempts.keys()]) {
            this.end(connectionId, 'the daemon is shutting down');
        }
    }

    private async answer(connectionId: string, offerSdp: string, reply: (envelope: SignalEnvelope) => void): Promise<void> {
        const startedAt = performance.now();
        // Before the checks, so nothing awaits between them and the attempt they let in.
        const [createPeer, ipv6] = await Promise.all([this.options.createPeer ?? weriftPeer(), this.options.ipv6Routes()]);
        if (this.attempts.has(connectionId)) {
            return;
        }
        const opening = [...this.attempts.values()].filter((attempt) => attempt.timer !== null).length;
        if (opening >= MAX_OPEN_ATTEMPTS) {
            reply({ connectionId, signal: { kind: 'close', reason: 'declined' } });
            return;
        }
        const hostAddresses = [...this.options.hostAddresses, ...(ipv6 ?? [])];
        const peer = createPeer({
            iceServers: this.options.iceServers(),
            iceUseDefaultStunServer: false,
            icePortRange: this.options.portRange ?? undefined,
            iceAdditionalHostAddresses: hostAddresses.length > 0 ? hostAddresses : undefined,
            iceUseIpv6: ipv6 === null
        });
        const timeoutMs = this.options.attemptTimeoutMs ?? DIRECT_ATTEMPT_TIMEOUT_MS;
        const attempt: Attempt = {
            peer,
            startedAt,
            answeredAt: 0,
            routedAt: null,
            offered: { ipv4: 0, ipv6: 0 },
            channel: null,
            bulk: null,
            fingerprints: fingerprintsOf(offerSdp),
            rerouting: Promise.resolve(),
            settleRoute: () => undefined,
            timer: setTimeout(() => {
                reply({ connectionId, signal: { kind: 'close', reason: 'timeout' } });
                this.end(connectionId, `did not open in time (${Math.round(timeoutMs / 1000)} s)${stalledAt(attempt)}`);
            }, timeoutMs)
        };
        this.attempts.set(connectionId, attempt);
        const current = () => this.attempts.get(connectionId) === attempt;

        peer.connectionStateChange.subscribe((state) => {
            if (!current()) {
                return;
            }

            if (state === 'failed') {
                // werift fails a pair that had no answer to its consent checks for 30 seconds (RFC 7675), as well as one that never connected.
                this.end(
                    connectionId,
                    attempt.timer === null
                        ? 'ICE failed: the client stopped answering consent checks'
                        : `ICE failed before the channel opened${stalledAt(attempt)}`
                );
            } else if (state === 'closed') {
                this.end(connectionId, 'the peer connection closed');
            }
        });

        peer.iceConnectionStateChange.subscribe((state) => {
            // werift says `completed` when it is done gathering as well, before any pair was checked.
            if (state === 'connected') {
                attempt.routedAt ??= performance.now();
            }
        });

        let binding: string | null = null;
        peer.onDataChannel.subscribe((raw) => {
            if (raw.label === DIRECT_BULK_CHANNEL_LABEL && current() && attempt.channel !== null && attempt.bulk === null) {
                attempt.bulk = raw;
                void this.carryBinary(connectionId, attempt, attempt.channel, raw);
                return;
            }

            if (!current() || attempt.channel !== null || raw.label !== DIRECT_CHANNEL_LABEL || binding === null) {
                raw.close();
                return;
            }
            const channel = directChannel(fromWerift(raw));
            attempt.channel = channel;

            channel.onClose(() => {
                if (current()) {
                    this.end(connectionId, 'the channel closed');
                }
            });

            void this.admit(connectionId, attempt, channel, binding, raw).catch((e) => {
                if (current()) {
                    this.log.warn('Letting a direct connection in failed:', errorText(e));
                    this.end(connectionId, 'the handshake failed');
                }
            });
        });

        try {
            await peer.setRemoteDescription({ type: 'offer', sdp: offerSdp });
            readTheLine(peer);
            checkWhenHeard(peer);
            const answerSdp = await describeRoutes(peer, current);

            if (answerSdp === null) {
                this.end(connectionId, 'no answer to send');

                return;
            }

            binding = channelBinding(offerSdp, answerSdp);
            attempt.answeredAt = performance.now();
            countRoutes(attempt.offered, answerSdp);
            reply({ connectionId, signal: { kind: 'answer', sdp: answerSdp } });
            this.sendLaterRoutes(connectionId, attempt, reply, () => attempt.channel !== null);
        } catch (e) {
            if (!current()) {
                return;
            }

            this.log.warn('Answering a direct connection failed:', errorText(e));
            reply({ connectionId, signal: { kind: 'close', reason: 'failed' } });
            this.end(connectionId, 'answering failed');
        }
    }

    /* The routes found after an answer left, until the connection `settled` on one. */
    private sendLaterRoutes(connectionId: string, attempt: Attempt, reply: (envelope: SignalEnvelope) => void, settled: () => boolean): void {
        const { peer } = attempt;

        if (!peer.canTrickleIceCandidates || peer.iceGatheringState === 'complete') {
            return;
        }

        const subscription = peer.onIceCandidate.subscribe((route) => {
            if (!route || settled() || this.attempts.get(connectionId) !== attempt) {
                subscription.unSubscribe();

                return;
            }

            const { candidate, sdpMid = null, sdpMLineIndex = null } = route;

            try {
                reply({ connectionId, signal: { kind: 'candidate', candidate, sdpMid, sdpMLineIndex } });
                countRoutes(attempt.offered, candidate);
            } catch (e) {
                this.log.warn('Sending a direct connection candidate failed:', errorText(e));
            }
        });
    }

    private reroute(connectionId: string, offerSdp: string, reply: (envelope: SignalEnvelope) => void): void {
        const attempt = this.attempts.get(connectionId)!;

        attempt.rerouting = attempt.rerouting
            .then(() => this.findAnotherRoute(connectionId, attempt, offerSdp, reply))
            // The route it had may still work, and a connection without one ends by itself.
            .catch((e) => this.log.warn(`Direct connection ${tagOf(connectionId)} could not look for another route:`, errorText(e)));
    }

    /* The client moved to another network or lost its route: an ICE restart under the DTLS session and the channels there are. */
    private async findAnotherRoute(connectionId: string, attempt: Attempt, offerSdp: string, reply: (envelope: SignalEnvelope) => void): Promise<void> {
        const { peer } = attempt;
        const current = (): boolean => this.attempts.get(connectionId) === attempt;

        // Another fingerprint would be another DTLS session, which nobody proved anything on.
        if (!current() || fingerprintsOf(offerSdp) !== attempt.fingerprints) {
            return;
        }

        const startedAt = performance.now();
        this.log.log(`Direct connection ${tagOf(connectionId)} looks for another route`);
        attempt.settleRoute();
        attempt.settleRoute = () => undefined;
        // The credentials of the relay this connection opened with may have expired since.
        peer.setConfiguration({ iceServers: this.options.iceServers() });
        await peer.setRemoteDescription({ type: 'offer', sdp: offerSdp });

        const watching = peer.iceConnectionStateChange.subscribe((state) => {
            if (state !== 'connected' || !current()) {
                return;
            }

            watching.unSubscribe();
            attempt.settleRoute();
            readTheLine(peer);
            this.keepRouteDirect(connectionId, attempt);
            this.log.log(
                `Direct connection ${tagOf(connectionId)} took another route after ${Math.round(performance.now() - startedAt)} ms (${selectedRoute(peer)})`
            );
        });

        // A search that comes after this one is the one to tell of a route.
        attempt.settleRoute = () => watching.unSubscribe();
        const answerSdp = await describeRoutes(peer, current);

        if (answerSdp !== null) {
            reply({ connectionId, signal: { kind: 'answer', sdp: answerSdp } });
            this.sendLaterRoutes(connectionId, attempt, reply, () => peer.iceConnectionState === 'connected');
        }
    }

    private keepRouteDirect(connectionId: string, attempt: Attempt): void {
        attempt.settleRoute();
        attempt.settleRoute = preferDirect(attempt.peer, {
            timers: this.options.routeTimers,
            told: (change) => this.log.log(`Direct connection ${tagOf(connectionId)} ${routeNews(attempt.peer, change)}`)
        });
    }

    private async carryBinary(connectionId: string, attempt: Attempt, channel: DirectChannel, raw: RTCDataChannel): Promise<void> {
        await until(() => raw.readyState !== 'connecting' || this.attempts.get(connectionId) !== attempt);

        // A client that asked for a file before this channel was open gets every file over the first one.
        if (!channel.carryBinaryOver(fromWerift(raw))) {
            raw.close();
        }
    }

    private async admit(connectionId: string, attempt: Attempt, channel: DirectChannel, binding: string, raw: { readyState: string }): Promise<void> {
        // werift hands the channel over a moment before it marks it open, and the challenge cannot go out before that.
        await until(() => raw.readyState === 'open' || this.attempts.get(connectionId) !== attempt);
        if (this.attempts.get(connectionId) !== attempt) {
            return;
        }
        const channelAt = performance.now();
        const access = await this.options.authenticate(channel, binding, remoteAddressOf(attempt.peer));
        if (this.attempts.get(connectionId) !== attempt) {
            return;
        }
        if (access === null) {
            // The refusal closes the channel once it has left, and that close ends the attempt.
            return;
        }
        if (attempt.timer) {
            clearTimeout(attempt.timer);
            attempt.timer = null;
        }

        const answerMs = Math.round(attempt.answeredAt - attempt.startedAt);
        const channelMs = Math.round(channelAt - attempt.answeredAt);
        const handshakeMs = Math.round(performance.now() - channelAt);
        const compressionLabel = channel.compression === DIRECT_STREAM_COMPRESSION ? ', deflate-stream' : channel.compression !== null ? ', deflate' : '';
        const { ipv4, ipv6 } = attempt.offered;
        const routedLabel = attempt.routedAt === null ? '' : `, ICE ${Math.round(attempt.routedAt - attempt.answeredAt)} ms`;
        const route = `offered ${ipv4} IPv4 and ${ipv6} IPv6, ${selectedRoute(attempt.peer)}${routedLabel}`;
        const phases = `answer ${answerMs} ms, channel ${channelMs} ms, handshake ${handshakeMs} ms`;
        this.log.log(
            `Direct connection ${tagOf(connectionId)} opened (${access.reachability}${compressionLabel}, ${route}, ${phases}, ${this.attempts.size} alive)`
        );
        this.keepRouteDirect(connectionId, attempt);
        this.options.open(channel, access);
    }

    private end(connectionId: string, reason: string): void {
        const attempt = this.attempts.get(connectionId);
        if (!attempt) {
            return;
        }
        this.attempts.delete(connectionId);
        attempt.settleRoute();
        this.log.log(`Direct connection ${tagOf(connectionId)} ended: ${reason} (${this.attempts.size} alive)`);
        if (attempt.timer) {
            clearTimeout(attempt.timer);
        }
        attempt.channel?.close(1000, 'Connection ended');
        void bestEffort('attempt.peer.close', closePeer(attempt.peer));
    }
}

// Enough of the id to follow one connection through the log without printing the whole of it.
function tagOf(connectionId: string): string {
    return connectionId.slice(0, 8);
}

/* The step an attempt that never opened was waiting on, for the log; empty for one that did open. */
function stalledAt(attempt: Attempt | undefined): string {
    if (attempt === undefined || attempt.timer === null) {
        return '';
    }

    if (attempt.answeredAt === 0) {
        return ', before the answer was ready';
    }

    if (attempt.channel !== null) {
        return ', the channel opened but the handshake did not finish';
    }

    if (attempt.routedAt !== null) {
        return ', a route worked but the channel did not open';
    }

    const { ipv4, ipv6 } = attempt.offered;
    const search = routeSearch(attempt.peer);
    const searched = search === null ? '' : `, ${search.tried} routes tried, the client was heard on ${search.heard}`;

    return `, no route worked (offered ${ipv4} IPv4 and ${ipv6} IPv6${searched})`;
}

async function until(ready: () => boolean): Promise<void> {
    while (!ready()) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

// werift waits for every gather it starts inside setLocalDescription, including TURN retries.
// Start them first so it can check the routes in the answer while the rest keep gathering.
async function gatherInitialRoutes(peer: RTCPeerConnection): Promise<void> {
    const gathering = Promise.allSettled(peer.iceTransports.map((transport) => transport.gather()));
    const timer = new AbortController();
    await Promise.race([gathering, wait(INITIAL_GATHER_MS, timer.signal)]);
    timer.abort();
}

function fingerprintsOf(sdp: string): string {
    return JSON.stringify(sdpFingerprints(sdp));
}

/* Answers the offer that was just applied, with the routes found by then; null when there is nobody to answer any more. */
async function describeRoutes(peer: RTCPeerConnection, current: () => boolean): Promise<string | null> {
    const answer = await peer.createAnswer();

    if (peer.canTrickleIceCandidates) {
        await gatherInitialRoutes(peer);
    }

    if (!current()) {
        return null;
    }

    await peer.setLocalDescription(answer);

    return current() ? (peer.localDescription?.sdp ?? null) : null;
}

function countRoutes(offered: Attempt['offered'], candidates: string): void {
    for (const [, address = ''] of candidates.matchAll(/candidate:\S+ \d+ \S+ \d+ (\S+) /g)) {
        offered[isIPv6(address) ? 'ipv6' : 'ipv4']++;
    }
}

function nominatedPair(peer: RTCPeerConnection) {
    return peer.iceTransports[0]?.connection.nominated ?? null;
}

/* What kind of route the connection took, for the log, which never gets an address. */
function selectedRoute(peer: RTCPeerConnection): string {
    const pair = nominatedPair(peer);

    if (pair === null) {
        return 'route unknown';
    }

    return `${pair.localCandidate.type} to ${pair.remoteCandidate.type} over ${isIPv6(pair.remoteAddr[0]) ? 'IPv6' : 'IPv4'}`;
}

function routeNews(peer: RTCPeerConnection, change: RouteChange): string {
    switch (change.kind) {
        case 'moved':
            return `moved off the relay after ${change.afterMs} ms (${selectedRoute(peer)})`;
        case 'returned':
            return `went back to the relay, the direct route stopped answering (${selectedRoute(peer)})`;
        case 'stayed':
            return `stays on the relay (${change.tried} direct routes tried, the client was heard on ${change.heard})`;
        case 'released':
            return 'gave its place on the relay back';
    }
}

/* The address the nominated candidate pair talks to, which is all `reachability` goes on; never proof of anything. */
function remoteAddressOf(peer: RTCPeerConnection): string | null {
    return nominatedPair(peer)?.remoteAddr[0] ?? null;
}
