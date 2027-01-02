import type { IceServer } from '@ruimte/pulsar';

/*
 * The servers of one attempt: this client's own STUN setting first, then what the signaling route
 * handed out (TURN credentials from the broker). ICE tries every candidate and prefers a direct pair
 * on its own, so nothing here decides between them; a URL both lists carry is kept once.
 */
export function mergeIceServers(own: RTCIceServer[], route: IceServer[]): RTCIceServer[] {
    const seen = new Set<string>();
    const merged: RTCIceServer[] = [];
    for (const server of [...own, ...route]) {
        const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter((url) => {
            // A STUN URL answers the same to everyone; a TURN URL with other credentials is another server.
            const id = /^stuns?:/.test(url) ? url : `${url} ${server.username ?? ''}`;
            if (seen.has(id)) {
                return false;
            }
            seen.add(id);
            return true;
        });
        if (urls.length > 0) {
            merged.push({ ...server, urls });
        }
    }
    return merged;
}

function candidateLines(sdp: string): string[] {
    return sdp.split(/\r?\n/).filter((line) => line.startsWith('a=candidate:'));
}

export function hasCandidate(sdp: string | undefined): boolean {
    return sdp !== undefined && candidateLines(sdp).length > 0;
}

/* Whether an offer has a route of every kind these servers can give, so nothing worth waiting for is still out. */
export function hasEveryRoute(sdp: string | undefined, servers: readonly RTCIceServer[]): boolean {
    const urls = servers.flatMap((server) => server.urls);
    const wanted = [
        ['srflx', /^stuns?:/],
        ['relay', /^turns?:/]
    ] as const;
    const kinds = wanted.filter(([, scheme]) => urls.some((url) => scheme.test(url)));

    return kinds.length > 0 && hasCandidate(sdp) && kinds.every(([type]) => candidateLines(sdp!).some((line) => typeOf(line) === type));
}

/* What makes two spellings one route: an SDP line and an event differ in the optional fields behind the type (generation, ufrag, network cost). */
function routeOf(candidate: string): string {
    const fields = candidate.trim().split(/\s+/);
    const tcpType = fields.indexOf('tcptype');

    return [...fields.slice(0, 8), ...(tcpType === -1 ? [] : [fields[tcpType + 1]])].join(' ');
}

function typeOf(route: string): string {
    return route.split(' ')[7] ?? '';
}

// Every signal counts against the broker's limit for this client's key, which all its machines and windows share.
const MAX_LATE_CANDIDATES = 4;

/*
 * The routes this side finds after its offer left. `next` hands out each route once, at most
 * `MAX_LATE_CANDIDATES` per attempt and never one the offer carried. The first relay goes before
 * anything else, then reflexive and relay routes take turns. Host routes come last, since those only help on
 * the network both sides are on.
 */
export class LateCandidates {
    private readonly known = new Set<string>();
    private readonly waiting = new Map<string, RTCIceCandidate>();
    private readonly sentTypes: string[] = [];

    offered(sdp: string): void {
        for (const line of candidateLines(sdp)) {
            const route = routeOf(line.slice('a='.length));
            this.known.add(route);
            this.waiting.delete(route);
        }
    }

    found(candidate: RTCIceCandidate): void {
        const route = routeOf(candidate.candidate);

        if (!this.known.has(route)) {
            this.known.add(route);
            this.waiting.set(route, candidate);
        }
    }

    next(gathering: boolean): RTCIceCandidate | null {
        if (this.sentTypes.length >= MAX_LATE_CANDIDATES) {
            return null;
        }

        const rank = (route: string): number => {
            const type = typeOf(route);
            const sent = this.sentTypes.filter((other) => other === type).length;

            if (type === 'relay' && sent === 0) {
                return -1;
            }

            return type === 'host' ? MAX_LATE_CANDIDATES : sent;
        };
        const [first] = [...this.waiting].sort(([left], [right]) => rank(left) - rank(right));

        if (first === undefined) {
            return null;
        }

        const [route, candidate] = first;
        const type = typeOf(route);
        const lastTurn = this.sentTypes.length === MAX_LATE_CANDIDATES - 1;

        // A relay takes longest to find and is often the only route that works, so the last turn waits for one.
        if (lastTurn && gathering && type !== 'relay' && !this.sentTypes.includes('relay')) {
            return null;
        }

        this.waiting.delete(route);
        this.sentTypes.push(type);

        return candidate;
    }
}

// The broker drops what one address sends past 20 frames a second, offers and other windows included.
const CANDIDATE_INTERVAL_MS = 100;

/*
 * One line for the late candidates of every attempt in this window, so machines opened together do not
 * send theirs in one burst. A sender answers whether it sent one, and then waits for its next turn at the
 * back; one that had nothing to send leaves the line and costs no turn.
 */
export class CandidateTurns {
    private readonly senders = new Set<() => boolean>();
    private resting = false;

    ask(sender: () => boolean): void {
        this.senders.add(sender);

        if (!this.resting) {
            this.advance();
        }
    }

    private advance(): void {
        this.resting = false;

        for (const sender of this.senders) {
            this.senders.delete(sender);

            if (sender()) {
                this.resting = true;
                setTimeout(() => {
                    // Not before now, so whoever asked in the meantime goes first.
                    this.senders.add(sender);
                    this.advance();
                }, CANDIDATE_INTERVAL_MS);
                return;
            }
        }
    }
}

interface StatsEntry {
    id?: string;
    type?: string;
    selectedCandidatePairId?: string;
    localCandidateId?: string;
    remoteCandidateId?: string;
    candidateType?: string;
    nominated?: boolean;
    selected?: boolean;
    state?: string;
}

/*
 * Whether the pair ICE is sending on goes through a TURN relay, read from a stats report: the pair
 * the transport names as selected (Chromium, Safari), else one marked selected (Firefox) or nominated
 * and succeeded. Null when the report names no pair yet, which is no answer either way.
 */
export function relayedFromStats(report: { values(): IterableIterator<unknown> }): boolean | null {
    const entries = [...report.values()] as StatsEntry[];
    const byId = new Map(entries.filter((entry) => entry.id !== undefined).map((entry) => [entry.id!, entry]));
    const selectedId = entries.find((entry) => entry.type === 'transport' && entry.selectedCandidatePairId !== undefined)?.selectedCandidatePairId;
    const pairs = entries.filter((entry) => entry.type === 'candidate-pair');
    const pair =
        (selectedId !== undefined ? byId.get(selectedId) : undefined) ??
        pairs.find((entry) => entry.selected === true) ??
        pairs.find((entry) => entry.nominated === true && entry.state === 'succeeded');
    if (pair === undefined) {
        return null;
    }
    const local = pair.localCandidateId !== undefined ? byId.get(pair.localCandidateId) : undefined;
    const remote = pair.remoteCandidateId !== undefined ? byId.get(pair.remoteCandidateId) : undefined;
    return local?.candidateType === 'relay' || remote?.candidateType === 'relay';
}
