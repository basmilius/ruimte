import type { RTCPeerConnection } from 'werift';

/* What one acknowledgement from the other end says, as the patched SCTP of werift hands it over. */
export interface Acknowledgement {
    readonly nowMs: number;

    /* The round trip of the newest chunk in it, or null when every chunk it covers was sent more than once. */
    readonly rttMs: number | null;
    readonly ackedBytes: number;
    readonly lostChunks: number;

    /* Whether the window was what held sending back. A window nobody fills says nothing about the line. */
    readonly windowFull: boolean;
}

/* A queue shorter than half the round trip, within these bounds, comes from the timing of packets and from work in both processes. */
const QUEUE_FREE_MIN_MS = 5;
const QUEUE_FREE_MAX_MS = 30;

/* Twice that is a queue to shrink, but a busy process alone makes one of up to this. */
const QUEUE_LONG_MIN_MS = 20;

/* The shortest round trip is looked up over one to two of these, since a connection may move to a longer route. */
const BASE_WINDOW_MS = 10_000;

/*
 * A full line keeps its speed when this end sends less, until its own queue is gone. When the speed falls along with
 * the window, the queue is somebody else's, and making room for it would leave nothing here.
 */
const CUTS_BEFORE_SHARING = 3;
const SHARED_RATE = 0.7;
const SHARING_MS = 10_000;

/* Loss without a queue up to this share is a radio dropping packets. Above it, a router is throwing them away. */
const RANDOM_LOSS_SHARE = 0.05;
const LOSS_SAMPLE_CHUNKS = 200;

const START_CHUNKS = 10;
const QUEUE_CUT = 0.8;
const LOSS_CUT = 0.7;

/*
 * How many bytes may be under way on a direct connection. werift takes every lost packet for a full line, which left
 * a tenth of a distant one in use. This reads the round trip as well: a full line first grows a queue.
 */
export class DelayCongestion {
    window: number;
    private readonly chunkBytes: number;
    private readonly floor: number;
    private slowStartUntil = Infinity;
    private base = { current: Infinity, previous: Infinity, since: 0 };
    private round = { shortest: Infinity, startedAt: 0, endsAt: 0, bytes: 0 };
    private bytesPerMs = 0;
    private queueMs = 0;
    private nextCutAt = 0;
    private cuts = { count: 0, bytesPerMs: 0 };
    private sharingUntil = 0;
    private seen = { chunks: 0, lost: 0 };
    private heavyLoss = false;
    private readonly routeNow: () => unknown;
    private route: { taken: unknown; sinceMs: number };

    /* `routeNow` names the route packets take, whatever it is: another answer is another line. */
    constructor(chunkBytes: number, routeNow: () => unknown = () => null) {
        this.chunkBytes = chunkBytes;
        this.routeNow = routeNow;
        this.route = { taken: routeNow(), sinceMs: -Infinity };
        this.floor = START_CHUNKS * chunkBytes;
        this.window = this.floor;
    }

    acknowledged({ nowMs, rttMs, ackedBytes, lostChunks, windowFull }: Acknowledgement): void {
        const taken = this.routeNow();

        if (taken !== this.route.taken) {
            this.route = { taken, sinceMs: nowMs };
            this.startOver(nowMs);
        }

        this.round.bytes += ackedBytes;

        // What was under way when the route changed says something about the line before it.
        if (rttMs !== null && nowMs - rttMs >= this.route.sinceMs) {
            this.measure(nowMs, rttMs);
        }

        this.countLoss(ackedBytes, lostChunks);

        const freeMs = Math.min(Math.max(this.shortestRtt() / 2, QUEUE_FREE_MIN_MS), QUEUE_FREE_MAX_MS);
        const sharing = nowMs < this.sharingUntil;
        const free = this.queueMs < freeMs;
        const queued = !sharing && this.queueMs > Math.max(2 * freeMs, QUEUE_LONG_MIN_MS);
        const congested = lostChunks > 0 && (this.heavyLoss || !free);

        if (free) {
            this.cuts = { count: 0, bytesPerMs: 0 };
        } else if (!sharing) {
            this.slowStartUntil = Math.min(this.slowStartUntil, this.window);
        }

        if ((queued || congested) && nowMs >= this.nextCutAt) {
            this.cut(nowMs, congested ? LOSS_CUT : QUEUE_CUT);

            return;
        }

        if (windowFull && ackedBytes > 0 && !congested && (free || sharing)) {
            this.grow(ackedBytes);
        }
    }

    /* Nothing came back at all, so sending starts over from a small window. */
    timedOut(): void {
        this.slowStartUntil = Math.max(this.floor, this.window * LOSS_CUT);
        this.window = this.floor;
    }

    /*
     * A direct route after a relay, or the way back. Against the shortest round trip of the other line this one
     * has a queue that never goes, or none at all. The window stays, since it is only a few round trips wrong.
     */
    private startOver(nowMs: number): void {
        this.base = { current: Infinity, previous: Infinity, since: nowMs };
        this.round = { shortest: Infinity, startedAt: nowMs, endsAt: nowMs, bytes: 0 };
        this.queueMs = 0;
        this.slowStartUntil = Infinity;
        this.nextCutAt = 0;
        this.cuts = { count: 0, bytesPerMs: 0 };
        this.sharingUntil = 0;
    }

    private grow(ackedBytes: number): void {
        if (this.window < this.slowStartUntil) {
            this.window += Math.min(ackedBytes, 2 * this.chunkBytes);

            return;
        }

        const perRound = Math.max(4 * this.chunkBytes, this.window / 16);
        this.window += Math.ceil((perRound * ackedBytes) / this.window);
    }

    private cut(nowMs: number, share: number): void {
        this.window = Math.max(this.floor, Math.floor(this.window * share));
        this.slowStartUntil = this.window;
        // The effect of this cut shows after one round trip, and the shortest of the round after it is what gets read.
        const roundTrip = this.shortestRtt();
        this.nextCutAt = Number.isFinite(roundTrip) ? nowMs + 2 * (roundTrip + this.queueMs) : nowMs;

        this.cuts = { count: this.cuts.count + 1, bytesPerMs: Math.max(this.cuts.bytesPerMs, this.bytesPerMs) };

        if (this.cuts.count > CUTS_BEFORE_SHARING && this.bytesPerMs < this.cuts.bytesPerMs * SHARED_RATE) {
            this.sharingUntil = nowMs + SHARING_MS;
            this.cuts = { count: 0, bytesPerMs: 0 };
        }
    }

    /* The shortest round trip of each half round, so one packet that waited in a busy process is no queue. */
    private measure(nowMs: number, rttMs: number): void {
        if (nowMs - this.base.since >= BASE_WINDOW_MS) {
            this.base = { current: rttMs, previous: this.base.current, since: nowMs };
        }

        this.base.current = Math.min(this.base.current, rttMs);
        this.round.shortest = Math.min(this.round.shortest, rttMs);

        if (nowMs < this.round.endsAt) {
            return;
        }

        this.queueMs = this.round.shortest - this.shortestRtt();
        this.bytesPerMs = this.round.bytes / Math.max(1, nowMs - this.round.startedAt);
        this.round = { shortest: Infinity, startedAt: nowMs, endsAt: nowMs + rttMs / 2, bytes: 0 };
    }

    private countLoss(ackedBytes: number, lostChunks: number): void {
        this.seen.chunks += ackedBytes / this.chunkBytes + lostChunks;
        this.seen.lost += lostChunks;

        if (this.seen.chunks >= LOSS_SAMPLE_CHUNKS) {
            this.heavyLoss = this.seen.lost / this.seen.chunks > RANDOM_LOSS_SHARE;
            this.seen = { chunks: 0, lost: 0 };
        }
    }

    private shortestRtt(): number {
        return Math.min(this.base.current, this.base.previous);
    }
}

/* What this sets on werift's SCTP. `congestion` is ours, from `patches/`. */
interface Association {
    maxPayloadSize: number;
    cwnd: number;
    congestion?: DelayCongestion;
}

/* Lets a connection send as fast as its line takes. Before the channel opens, and once the description names one. */
export function readTheLine(peer: RTCPeerConnection): void {
    const association = peer.sctpTransport?.sctp as unknown as Partial<Association> | undefined;

    if (typeof association?.maxPayloadSize !== 'number' || typeof association.cwnd !== 'number') {
        return;
    }

    association.congestion = new DelayCongestion(association.maxPayloadSize, () => peer.iceTransports?.[0]?.connection.nominated);
    association.cwnd = association.congestion.window;
}
