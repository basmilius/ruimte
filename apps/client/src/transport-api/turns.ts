/* Work that runs at most `limit` at a time; the rest waits its turn, first come, first served. */
export class Turns {
    private readonly limit: number;
    private readonly waiting: (() => void)[] = [];
    private running = 0;

    constructor(limit: number) {
        this.limit = limit;
    }

    /* Work whose signal aborts while it waits never starts. Work under way keeps its turn until it ends. */
    async run<Value>(work: () => Promise<Value>, signal?: AbortSignal): Promise<Value> {
        signal?.throwIfAborted();

        if (this.running < this.limit) {
            this.running += 1;
        } else {
            await this.turn(signal);
        }

        try {
            return await work();
        } finally {
            const next = this.waiting.shift();

            // The turn passes straight to the next in line, so `running` counts it without a gap another call could take.
            if (next === undefined) {
                this.running -= 1;
            } else {
                next();
            }
        }
    }

    private turn(signal?: AbortSignal): Promise<void> {
        return new Promise((resolve, reject) => {
            const begin = () => {
                signal?.removeEventListener('abort', leave);
                resolve();
            };

            const leave = () => {
                this.waiting.splice(this.waiting.indexOf(begin), 1);
                reject(signal?.reason);
            };

            this.waiting.push(begin);
            signal?.addEventListener('abort', leave, { once: true });
        });
    }
}
