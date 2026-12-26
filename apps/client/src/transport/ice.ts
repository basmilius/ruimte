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

/* What makes two spellings one route: an SDP line and an event differ in the optional fields behind the type (generation, ufrag, network cost). */
function routeOf(candidate: string): string {
    const fields = candidate.trim().split(/\s+/);
    const tcpType = fields.indexOf('tcptype');

    return [...fields.slice(0, 8), ...(tcpType === -1 ? [] : [fields[tcpType + 1]])].join(' ');
}

/*
 * The routes this side finds after its offer left, held until the machine can take them: it drops a
 * candidate for an attempt it does not know yet. Each route goes out once, and never one the offer carried,
 * since every signal counts against the broker's limit for this client's key.
 */
export class LateCandidates {
    private readonly known = new Set<string>();
    private readonly send: (candidate: RTCIceCandidate) => void;
    private held: RTCIceCandidate[] | null = [];

    constructor(send: (candidate: RTCIceCandidate) => void) {
        this.send = send;
    }

    offered(sdp: string): void {
        for (const line of candidateLines(sdp)) {
            this.known.add(routeOf(line.slice('a='.length)));
        }
    }

    found(candidate: RTCIceCandidate): void {
        if (this.held !== null) {
            this.held.push(candidate);
            return;
        }

        const route = routeOf(candidate.candidate);

        if (!this.known.has(route)) {
            this.known.add(route);
            this.send(candidate);
        }
    }

    release(): void {
        const held = this.held ?? [];
        this.held = null;

        for (const candidate of held) {
            this.found(candidate);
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
