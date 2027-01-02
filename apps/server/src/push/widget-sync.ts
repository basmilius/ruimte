import type { PushSubscribePayload } from '@ruimte/contracts';
import type { PushWidgetState } from '@ruimte/pulsar';
import { MAX_WAIT_MS } from '../timers.ts';
import { widgetKey } from './widget-state.ts';

interface WidgetSyncOptions {
    now(): number;
    schedule(delayMs: number, run: () => void): () => void;
    subscriptions(): Promise<Array<{ sessionId: string; subscription: PushSubscribePayload }>>;
    state(): PushWidgetState;
    connected(sessionId: string): boolean;
    /* Whether the push went out; false for a state that fits in none. */
    send(sessionId: string, subscription: PushSubscribePayload, state: PushWidgetState): Promise<boolean>;
    queue(work: () => Promise<void>): void;
}

interface Told {
    /* What the widgets show, null while nothing says so: the app was open since, or a push failed. */
    key: string | null;
    sentAt: number;
}

// One prompt moves several agents, and each step of it would otherwise be a push.
const SETTLE_MS = 5_000;
// Apple advises two or three background pushes an hour and drops what goes beyond a budget it does not tell.
export const WIDGET_INTERVAL_MS = 20 * 60_000;

/*
 * Keeps the widgets of each device level with the machine through silent pushes, for the changes no alert tells. An
 * alert or a read that carried the state counts as told. In memory only, so a restart costs one push more per device.
 */
export class WidgetSync {
    private readonly told = new Map<string, Told>();
    private readonly options: WidgetSyncOptions;
    private cancel: (() => void) | null = null;
    private dueAt = Infinity;

    constructor(options: WidgetSyncOptions) {
        this.options = options;
    }

    changed(): void {
        this.arm(SETTLE_MS);
    }

    /* The app writes its widgets itself while it is open, so what it leaves behind is not known here. */
    forget(sessionId: string): void {
        const told = this.told.get(sessionId);

        if (told) {
            told.key = null;
        }
    }

    tell(sessionId: string, state: PushWidgetState, silent: boolean): void {
        this.told.set(sessionId, { key: widgetKey(state), sentAt: silent ? this.options.now() : (this.told.get(sessionId)?.sentAt ?? 0) });
    }

    private async look(): Promise<void> {
        const subscriptions = (await this.options.subscriptions()).filter(({ subscription }) => subscription.widgets);
        let next = Infinity;

        for (const sessionId of this.told.keys()) {
            if (!subscriptions.some((entry) => entry.sessionId === sessionId)) {
                this.told.delete(sessionId);
            }
        }

        for (const { sessionId, subscription } of subscriptions) {
            const state = this.options.state();
            const told = this.told.get(sessionId);

            if (this.options.connected(sessionId) || told?.key === widgetKey(state)) {
                continue;
            }

            const wait = (told?.sentAt ?? 0) + WIDGET_INTERVAL_MS - this.options.now();

            if (wait > 0) {
                next = Math.min(next, wait);

                continue;
            }

            if (await this.options.send(sessionId, subscription, state)) {
                this.tell(sessionId, state, true);
            } else {
                this.told.set(sessionId, { key: null, sentAt: this.options.now() });
                next = Math.min(next, WIDGET_INTERVAL_MS);
            }
        }

        if (next !== Infinity) {
            this.arm(next);
        }
    }

    private arm(delayMs: number): void {
        const dueAt = this.options.now() + delayMs;

        if (this.cancel !== null && this.dueAt <= dueAt) {
            return;
        }

        this.cancel?.();
        this.dueAt = dueAt;

        // A timer that slept along with the machine runs late by as long, so the clock is read again every minute.
        this.cancel = this.options.schedule(Math.min(delayMs, MAX_WAIT_MS), () => {
            this.cancel = null;
            this.options.queue(() => this.look());
        });
    }
}
