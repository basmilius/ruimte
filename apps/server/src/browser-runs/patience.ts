import type { Clock } from '@adecore/agents/coordination';
import { StepProblem } from './page-driver.ts';

const TICK_MS = 100;

export function sleep(clock: Clock, ms: number): Promise<void> {
    return new Promise((resolve) => clock.setTimeout(resolve, ms));
}

/*
 * The time one step may take. It stands still while `held` says a request waits for the person, so
 * a yes that took minutes finds the step where it was.
 */
export class Patience {
    private readonly clock: Clock;
    private readonly held: () => boolean;
    private left: number;

    constructor(clock: Clock, limitMs: number, held: () => boolean) {
        this.clock = clock;
        this.left = limitMs;
        this.held = held;
    }

    get over(): boolean {
        return this.left <= 0;
    }

    /* The outcome of work that began, or a `timeout` once the time is up; the work itself goes on unheard. */
    within<T>(work: Promise<T>, late: () => StepProblem): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            let settled = false;
            const settle = (outcome: () => void): void => {
                if (!settled) {
                    settled = true;
                    outcome();
                }
            };
            const tick = (): void => {
                if (settled) {
                    return;
                }
                this.spend(TICK_MS);
                if (this.over) {
                    settle(() => reject(late()));
                    return;
                }
                this.clock.setTimeout(tick, TICK_MS);
            };
            work.then(
                (value) => settle(() => resolve(value)),
                (error: unknown) => settle(() => reject(error))
            );
            this.clock.setTimeout(tick, TICK_MS);
        });
    }

    async pause(ms: number): Promise<void> {
        await sleep(this.clock, ms);
        this.spend(ms);
    }

    private spend(ms: number): void {
        if (!this.held()) {
            this.left -= ms;
        }
    }
}
