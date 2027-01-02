/* Pictures one queue takes at once, so zooming out over thirty pages is no spike of thirty. */
const MAX_CAPTURES = 2;

/* The pictures waiting to be taken: one per key at a time, and a newer ask replaces one that has not started. */
export class CaptureQueue<Job extends { readonly key: string }> {
    private readonly run: (job: Job) => Promise<void>;
    private readonly busy = new Set<string>();
    private waiting: Job[] = [];

    constructor(run: (job: Job) => Promise<void>) {
        this.run = run;
    }

    add(job: Job): void {
        this.drop(job.key);
        this.waiting.push(job);
        this.next();
    }

    drop(key: string): void {
        this.waiting = this.waiting.filter((job) => job.key !== key);
    }

    isBusy(key: string): boolean {
        return this.busy.has(key);
    }

    private next(): void {
        while (this.busy.size < MAX_CAPTURES) {
            const job = this.waiting.find(({ key }) => !this.busy.has(key));

            if (job === undefined) {
                return;
            }

            this.drop(job.key);
            this.busy.add(job.key);
            void this.run(job).finally(() => {
                this.busy.delete(job.key);
                this.next();
            });
        }
    }
}
