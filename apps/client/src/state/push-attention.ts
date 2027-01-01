import type { PushAttentionEntry } from '@ruimte/contracts';
import { useSyncExternalStore } from 'react';
import { createListeners } from '@/listeners';
import { endpointKey, splitKey } from '@/state/keys';
import { readOnEveryOpen, type Transport, fireAndForget } from '@/transport-api/transport';

const listeners = createListeners();

export const subscribePushAttention = listeners.subscribe;

export class PushAttentionSync {
    private readonly entries = new Map<string, PushAttentionEntry>();
    private visible: ReadonlySet<string> = new Set();
    private readonly pending = new Set<string>();
    private readonly off: (() => void)[];
    private generation = 0;
    // What the machine holds from before its marks start is left alone; null until it says.
    private marksFrom: number | null = null;
    private turns = false;
    // The nodes an event named since the link opened, which the list asked for then may lack.
    private readonly fresh = new Set<string>();
    private disposed = false;

    private readonly transport: Transport;

    constructor(transport: Transport) {
        this.transport = transport;
        this.off = [
            transport.on('push.attention', (entry) => {
                this.fresh.add(entry.nodeId);
                this.receive(entry);
            }),
            readOnEveryOpen(
                transport,
                // A failed ask leaves the marks as they were; the next fresh link asks again.
                () => void fireAndForget('push.attention', this.refresh()),
                () => {
                    this.generation++;
                    this.fresh.clear();
                }
            )
        ];
    }

    setVisible(nodes: ReadonlySet<string>): void {
        this.visible = nodes;
        for (const id of nodes) {
            this.markSeen(id);
        }
    }

    markSeen(nodeId: string): void {
        const entry = this.entries.get(nodeId);
        if (this.disposed || !entry || entry.readThrough >= entry.issuedAt || this.transport.status !== 'open') {
            return;
        }
        const key = JSON.stringify([nodeId, entry.issuedAt]);
        if (this.pending.has(key)) {
            return;
        }
        this.pending.add(key);
        void fireAndForget(
            'push.read',
            this.transport.request('push.read', { nodeId, issuedAt: entry.issuedAt }).then(() => {
                this.receive({ ...entry, readThrough: entry.issuedAt });
            })
        ).finally(() => this.pending.delete(key));
    }

    /* The nodes the machine holds something unread for. A turn that ended or a task that failed, whether or not a client was there. */
    unread(): string[] {
        const from = this.marksFrom;
        if (from === null) {
            return [];
        }
        return [...this.entries.values()].filter((entry) => entry.readThrough < entry.issuedAt && entry.issuedAt >= from).map((entry) => entry.nodeId);
    }

    /* Whether the machine keeps every turn that ended, read on any client, so nothing here has to. */
    keepsTurns(): boolean {
        return this.turns;
    }

    /* When the last turn of each node ended, read or not, as far as the machine kept it. */
    finished(): [nodeId: string, end: TurnEnd][] {
        return [...this.entries.values()].flatMap(({ nodeId, finishedAt, readAt }) =>
            finishedAt === undefined ? [] : [[nodeId, { at: finishedAt, readAt: readAt ?? null }]]
        );
    }

    /* Whether the entry of this node still waits to be acknowledged when it comes into view. */
    awaitsRead(nodeId: string): boolean {
        const entry = this.entries.get(nodeId);

        return entry !== undefined && entry.readThrough < entry.issuedAt;
    }

    dispose(): void {
        this.disposed = true;
        this.generation++;
        this.off.forEach((off) => off());
    }

    private receive(entry: PushAttentionEntry): void {
        this.merge(entry);
        listeners.notify();
    }

    private merge(entry: PushAttentionEntry): void {
        const previous = this.entries.get(entry.nodeId);
        // Spread first, since the entry an acknowledgment writes back is from before the machine noted when it was read.
        const merged = {
            ...previous,
            ...entry,
            issuedAt: Math.max(entry.issuedAt, previous?.issuedAt ?? 0),
            readThrough: Math.max(entry.readThrough, previous?.readThrough ?? 0)
        };
        this.entries.set(entry.nodeId, merged);
        if (this.visible.has(entry.nodeId)) {
            this.markSeen(entry.nodeId);
        }
    }

    private async refresh(): Promise<void> {
        const generation = this.generation;
        const { entries, marksFrom, turns } = await this.transport.request('push.attention', {});

        if (generation !== this.generation) {
            return;
        }

        this.marksFrom = marksFrom ?? null;
        this.turns = turns === true;
        const listed = new Set(entries.map((entry) => entry.nodeId));

        for (const nodeId of this.entries.keys()) {
            if (!listed.has(nodeId) && !this.fresh.has(nodeId)) {
                this.entries.delete(nodeId);
            }
        }

        for (const entry of entries) {
            this.merge(entry);
        }

        listeners.notify();
    }
}

const machines = new Map<string, PushAttentionSync>();

export function watchPushAttention(endpointId: string, transport: Transport): () => void {
    const sync = new PushAttentionSync(transport);
    machines.set(endpointId, sync);
    return () => {
        sync.dispose();
        if (machines.get(endpointId) === sync) {
            machines.delete(endpointId);
            turnEnds = null;
        }
    };
}

/* The nodes a person can see, by the machine each runs on: the notifications of a machine are about its own nodes only. */
export function seePushNotifications(visibleOn: ReadonlyMap<string, ReadonlySet<string>>): void {
    for (const [id, sync] of machines) {
        sync.setVisible(visibleOn.get(id) ?? new Set());
    }
}

/* What every watched machine holds unread, keyed with `endpointKey`, for the nodes of every project on it. */
export function unreadOnMachines(): string[] {
    return [...machines].flatMap(([endpointId, sync]) => sync.unread().map((nodeId) => endpointKey(endpointId, nodeId)));
}

/* When the last turn of a node ended and when a person last read it; `readAt` is null while its machine did not say. */
interface TurnEnd {
    at: number;
    readAt: number | null;
}

/* The last turn of every node, keyed with `endpointKey`. */
export type TurnEnds = Readonly<Record<string, TurnEnd>>;

let turnEnds: TurnEnds | null = null;

listeners.subscribe(() => {
    turnEnds = null;
});

/* The same object until something changed, or React would read it as new on every render. */
function turnEndsOnMachines(): TurnEnds {
    turnEnds ??= Object.fromEntries(
        [...machines].flatMap(([endpointId, sync]) => sync.finished().map(([nodeId, end]) => [endpointKey(endpointId, nodeId), end]))
    );

    return turnEnds;
}

export function useTurnEnds(): TurnEnds {
    return useSyncExternalStore(subscribePushAttention, turnEndsOnMachines);
}

export function keepsTurns(endpointId: string): boolean {
    return machines.get(endpointId)?.keepsTurns() ?? false;
}

/* Whether this node has an entry that panning it into view would acknowledge. */
export function awaitsRead(key: string): boolean {
    const { endpointId, id } = splitKey(key);

    return machines.get(endpointId)?.awaitsRead(id) ?? false;
}
