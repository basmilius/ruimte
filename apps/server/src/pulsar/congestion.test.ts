import { describe, expect, test } from 'bun:test';
import type { RTCPeerConnection } from 'werift';
import { DelayCongestion, readTheLine } from './congestion.ts';

const CHUNK_BYTES = 1_160;

interface Line {
    mbit: number;
    rttMs: number;
    /* How long a packet may wait in front of the line before the router drops it. */
    bufferMs?: number;
    /* Every so many packets one is lost for no reason. */
    loseEvery?: number;
}

/* Sends for ten virtual seconds over a line that serves packets one by one, and acknowledges every packet. */
function sendOver({ mbit, rttMs, bufferMs = 250, loseEvery = 0 }: Line) {
    const congestion = new DelayCongestion(CHUNK_BYTES);
    const arrivals: Array<{ at: number; sentAt: number; lost: boolean }> = [];
    const waits: number[] = [];
    let nowMs = 0;
    let freeAt = 0;
    let underWay = 0;
    let sent = 0;
    let delivered = 0;

    while (nowMs < 10_000) {
        while (underWay + CHUNK_BYTES <= congestion.window) {
            const wait = Math.max(0, freeAt - nowMs);
            sent += 1;
            underWay += CHUNK_BYTES;
            const lost = wait > bufferMs || (loseEvery > 0 && sent % loseEvery === 0);

            if (wait <= bufferMs) {
                freeAt = Math.max(freeAt, nowMs) + (CHUNK_BYTES * 8) / (mbit * 1_000);
            }

            arrivals.push({ at: Math.max(freeAt, nowMs) + rttMs, sentAt: nowMs, lost });
        }

        const next = arrivals.shift()!;
        nowMs = Math.max(nowMs, next.at);
        const windowFull = underWay + CHUNK_BYTES > congestion.window;
        underWay -= CHUNK_BYTES;

        congestion.acknowledged({
            nowMs,
            rttMs: next.lost ? null : nowMs - next.sentAt,
            ackedBytes: next.lost ? 0 : CHUNK_BYTES,
            lostChunks: next.lost ? 1 : 0,
            windowFull
        });

        if (!next.lost) {
            delivered += CHUNK_BYTES;
        }

        if (nowMs > 5_000) {
            waits.push(nowMs - next.sentAt - rttMs);
        }
    }

    return { congestion, mbit: (delivered * 8) / 10_000 / 1_000, queueMs: waits.toSorted((left, right) => left - right)[Math.floor(waits.length / 2)]! };
}

describe('DelayCongestion', () => {
    test('fills a line and keeps the queue in front of it short', () => {
        const near = sendOver({ mbit: 20, rttMs: 40 });
        expect(near.mbit).toBeGreaterThan(18);
        expect(near.queueMs).toBeLessThan(60);

        const far = sendOver({ mbit: 100, rttMs: 100 });
        expect(far.mbit).toBeGreaterThan(75);
        expect(far.queueMs).toBeLessThan(70);
    });

    test('a packet lost now and then does not slow it down', () => {
        expect(sendOver({ mbit: 100, rttMs: 100, loseEvery: 1_000 }).mbit).toBeGreaterThan(70);
        expect(sendOver({ mbit: 20, rttMs: 40, loseEvery: 100 }).mbit).toBeGreaterThan(17);
    });

    test('backs off for a router that drops what does not fit, though no queue shows', () => {
        const congestion = new DelayCongestion(CHUNK_BYTES);
        const grown = growFreely(congestion);

        for (let i = 0; i < 100; i++) {
            congestion.acknowledged({ nowMs: 10_000 + i * 40, rttMs: 40, ackedBytes: 9 * CHUNK_BYTES, lostChunks: 1, windowFull: true });
        }

        expect(congestion.window).toBeLessThan(grown / 2);
    });

    test('holds its ground beside traffic of somebody else that keeps the queue full', () => {
        const congestion = new DelayCongestion(CHUNK_BYTES);
        growFreely(congestion);
        const windows: number[] = [];

        // The queue stays at 150 ms whatever this end does, so what comes back follows the window.
        for (let nowMs = 10_000; nowMs < 18_000; nowMs += 10) {
            congestion.acknowledged({ nowMs, rttMs: 190, ackedBytes: (congestion.window * 10) / 190, lostChunks: 0, windowFull: true });
            windows.push(congestion.window);
        }

        expect(windows.at(-1)).toBeGreaterThan(Math.min(...windows) * 2);
    });

    test('a longer route gets a round trip of its own instead of a queue that never goes', () => {
        const growth = (tellsTheRoute: boolean) => {
            let route = 'direct';
            const congestion = new DelayCongestion(CHUNK_BYTES, () => (tellsTheRoute ? route : null));

            for (let nowMs = 0; nowMs < 2_000; nowMs += 10) {
                congestion.acknowledged({ nowMs, rttMs: 5, ackedBytes: congestion.window / 2, lostChunks: 0, windowFull: congestion.window < 200_000 });
            }

            route = 'relay';
            const before = congestion.window;

            // What left over the short route just before still says 5 ms.
            for (let nowMs = 2_000; nowMs < 4_000; nowMs += 10) {
                congestion.acknowledged({
                    nowMs,
                    rttMs: nowMs < 2_050 ? nowMs - 1_995 : 120,
                    ackedBytes: congestion.window / 12,
                    lostChunks: 0,
                    windowFull: true
                });
            }

            return congestion.window / before;
        };

        expect(growth(true)).toBeGreaterThan(2);
        expect(growth(false)).toBeLessThan(1);
    });

    test('a window nobody fills does not grow', () => {
        const congestion = new DelayCongestion(CHUNK_BYTES);
        const start = congestion.window;
        congestion.acknowledged({ nowMs: 0, rttMs: 40, ackedBytes: CHUNK_BYTES, lostChunks: 0, windowFull: false });
        expect(congestion.window).toBe(start);
    });

    test('starts over from a small window when nothing comes back', () => {
        const congestion = new DelayCongestion(CHUNK_BYTES);
        const start = congestion.window;
        growFreely(congestion);
        congestion.timedOut();
        expect(congestion.window).toBe(start);
    });
});

/* Acknowledges a full window for ten seconds on a line without a queue, up to a megabyte. */
function growFreely(congestion: DelayCongestion): number {
    for (let nowMs = 0; nowMs < 10_000 && congestion.window < 1_000_000; nowMs += 10) {
        congestion.acknowledged({ nowMs, rttMs: 40, ackedBytes: congestion.window / 4, lostChunks: 0, windowFull: true });
    }

    return congestion.window;
}

describe('readTheLine', () => {
    test('sets the window of an association, and leaves a connection without one alone', () => {
        const association = { maxPayloadSize: CHUNK_BYTES, cwnd: 3 * CHUNK_BYTES, congestion: undefined };
        readTheLine({ sctpTransport: { sctp: association } } as unknown as RTCPeerConnection);
        expect(association.cwnd).toBe(10 * CHUNK_BYTES);
        expect(association.congestion).toBeInstanceOf(DelayCongestion);

        expect(() => readTheLine({} as unknown as RTCPeerConnection)).not.toThrow();
    });
});
