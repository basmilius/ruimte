import type { Timers } from '@/browser/timers';

/* Timers that only fire when a test moves the clock on with `tick`, in order of time, one that a callback sets within the same tick included. */
export class ManualTimers implements Timers {
    private readonly waiting = new Map<number, { run: () => void; at: number }>();
    private clock = 0;
    private lastId = 0;

    get size(): number {
        return this.waiting.size;
    }

    set(run: () => void, ms: number): number {
        this.lastId += 1;
        this.waiting.set(this.lastId, { run, at: this.clock + ms });

        return this.lastId;
    }

    clear(timer: unknown): void {
        this.waiting.delete(timer as number);
    }

    tick(ms: number): void {
        const until = this.clock + ms;

        for (;;) {
            const due = [...this.waiting].filter(([, timer]) => timer.at <= until).sort((one, other) => one[1].at - other[1].at)[0];

            if (due === undefined) {
                break;
            }

            this.waiting.delete(due[0]);
            this.clock = due[1].at;
            due[1].run();
        }

        this.clock = until;
    }
}
