import type { Timers } from '../timers.ts';

/* How a place in line ends: the app is the waiter's now, its session went without a word, or its turn or node ended. */
export type LineOutcome = 'yours' | 'dropped' | 'gone';

/* How long an agent keeps an app it does nothing in while another waits for it. Without it two agents that each want the app of the other would wait for good. */
export const APP_IDLE_MS = 10_000;

/* How soon an app is looked at again whose agent is not idle: it still acts there, or the person holds it. */
const RECHECK_MS = 1_000;

interface Waiter {
    nodeId: string;
    settle: (outcome: LineOutcome) => void;
}

interface Lane {
    holder: string | null;
    acting: number;
    touchedAt: number;
    line: Waiter[];
    cancelCheck: (() => void) | null;
    // Who read the app, and whether another agent acted in it since.
    readers: Map<string, 'fresh' | 'stale'>;
}

interface AppLanesOptions {
    now: () => number;
    timers: Timers;
    /* Whether the person holds this agent's session, which is no idling of the agent. */
    held: (nodeId: string) => boolean;
    changed: () => void;
}

/*
 * Which agent acts in which app, and who waits for it. An app has one focused element and its keys go to
 * the whole process, so two agents in one app would type through each other; in different apps they work
 * side by side. An agent has an app from its first action there until its turn ends or another waits while
 * it does nothing in it. Reading takes nothing.
 */
export class AppLanes {
    private readonly options: AppLanesOptions;
    private readonly lanes = new Map<string, Lane>();

    constructor(options: AppLanesOptions) {
        this.options = options;
    }

    holder(bundleId: string): string | null {
        return this.lanes.get(bundleId)?.holder ?? null;
    }

    /* The agents that wait for an app, each once. */
    get waiting(): string[] {
        return [...new Set([...this.lanes.values()].flatMap((lane) => lane.line.map((waiter) => waiter.nodeId)))];
    }

    /* Every place in line, with who has the app it is for. */
    get line(): { nodeId: string; bundleId: string; holder: string | null }[] {
        return [...this.lanes].flatMap(([bundleId, lane]) => lane.line.map(({ nodeId }) => ({ nodeId, bundleId, holder: lane.holder })));
    }

    /* Whether this agent could act in the app now, without taking it. */
    free(bundleId: string, nodeId: string): boolean {
        const lane = this.lanes.get(bundleId);

        return lane === undefined || lane.holder === nodeId || (lane.holder === null && lane.line.length === 0);
    }

    /* Whether the app is this agent's, taking it when it is nobody's. */
    take(bundleId: string, nodeId: string): boolean {
        if (!this.free(bundleId, nodeId)) {
            return false;
        }

        const lane = this.lane(bundleId);

        if (lane.holder === null) {
            lane.holder = nodeId;
            lane.touchedAt = this.options.now();
        }

        return true;
    }

    /* Joins the line for an app; the returned function leaves it again without an outcome. */
    wait(bundleId: string, nodeId: string, settle: (outcome: LineOutcome) => void): () => void {
        const lane = this.lane(bundleId);
        const waiter: Waiter = { nodeId, settle };

        lane.line.push(waiter);
        this.options.changed();
        this.review(bundleId, lane);

        return () => {
            if (lane.line.includes(waiter)) {
                lane.line = lane.line.filter((candidate) => candidate !== waiter);
                this.options.changed();
                this.review(bundleId, lane);
            }
        };
    }

    /* An action of this agent goes to the app; the returned function says it is over. */
    acting(bundleId: string, nodeId: string): () => void {
        const lane = this.lane(bundleId);

        lane.acting++;
        this.outdate(lane, nodeId);

        return () => {
            lane.acting--;
            lane.touchedAt = this.options.now();
            // Again, since another agent may have read the app halfway.
            this.outdate(lane, nodeId);
            this.review(bundleId, lane);
        };
    }

    /* This agent reads the app; the returned function takes that back for a reading that failed. */
    reading(bundleId: string, nodeId: string): () => void {
        const { readers } = this.lane(bundleId);
        const before = readers.get(nodeId);

        readers.set(nodeId, 'fresh');

        return () => {
            if (before === undefined) {
                readers.delete(nodeId);
            } else {
                readers.set(nodeId, before);
            }
        };
    }

    /* Whether another agent acted in the app since this one read it. */
    outdated(bundleId: string, nodeId: string): boolean {
        return this.lanes.get(bundleId)?.readers.get(nodeId) === 'stale';
    }

    /* Everything of one agent goes: its apps to whoever waits for them, and its own places in line. */
    release(nodeId: string, outcome: Exclude<LineOutcome, 'yours'>): void {
        const left: Waiter[] = [];

        for (const [bundleId, lane] of this.lanes) {
            left.push(...lane.line.filter((waiter) => waiter.nodeId === nodeId));
            lane.line = lane.line.filter((waiter) => waiter.nodeId !== nodeId);
            lane.readers.delete(nodeId);

            if (lane.holder === nodeId) {
                this.handOver(lane);
            }

            this.review(bundleId, lane);
        }

        if (left.length > 0) {
            this.options.changed();
        }

        for (const waiter of left) {
            waiter.settle(outcome);
        }
    }

    /* Nobody has an app any more, and whoever waits hears so. */
    drop(): void {
        const waiters = [...this.lanes.values()].flatMap((lane) => {
            lane.cancelCheck?.();

            return lane.line;
        });

        this.lanes.clear();
        this.options.changed();

        for (const waiter of waiters) {
            waiter.settle('dropped');
        }
    }

    private lane(bundleId: string): Lane {
        const known = this.lanes.get(bundleId);

        if (known !== undefined) {
            return known;
        }

        const lane: Lane = { holder: null, acting: 0, touchedAt: 0, line: [], cancelCheck: null, readers: new Map() };
        this.lanes.set(bundleId, lane);

        return lane;
    }

    private outdate(lane: Lane, actor: string): void {
        for (const reader of lane.readers.keys()) {
            if (reader !== actor) {
                lane.readers.set(reader, 'stale');
            }
        }
    }

    /* The first in line has the app from this moment, so nobody who asks later gets there first. */
    private handOver(lane: Lane): void {
        const next = lane.line.shift();

        lane.holder = next?.nodeId ?? null;
        lane.touchedAt = this.options.now();

        if (next !== undefined) {
            this.options.changed();
            next.settle('yours');
        }
    }

    private review(bundleId: string, lane: Lane): void {
        lane.cancelCheck?.();
        lane.cancelCheck = null;

        if (lane.holder === null || lane.line.length === 0) {
            return;
        }

        const now = this.options.now();

        if (lane.acting > 0 || this.options.held(lane.holder)) {
            lane.touchedAt = now;
            lane.cancelCheck = this.options.timers.set(() => this.review(bundleId, lane), RECHECK_MS);

            return;
        }

        const left = lane.touchedAt + APP_IDLE_MS - now;

        if (left > 0) {
            lane.cancelCheck = this.options.timers.set(() => this.review(bundleId, lane), left);

            return;
        }

        this.handOver(lane);
        this.review(bundleId, lane);
    }
}
