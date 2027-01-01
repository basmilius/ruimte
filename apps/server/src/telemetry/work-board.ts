const SLOTS = 64;
const TIME_BYTES = 8;
const LABEL_BYTES = 62;
// The time it began, how it holds the thread, the length of its label and the label.
const SLOT_BYTES = TIME_BYTES + 2 + LABEL_BYTES;
const FREE = 0;
const WAITS = 1;
const HOLDS_THREAD = 2;

/* Work the main thread began and did not finish yet, by its type and never its payload. */
export interface OpenWork {
    readonly label: string;
    readonly at: number;

    /* Whether its own code was on the thread, so nothing else can be what blocks. Without it the work waits, or goes on after a wait. */
    readonly holdsThread: boolean;
}

/*
 * What the main thread is busy with, in memory the hang watchdog's worker shares. A heartbeat only says what began
 * before it, while the work that blocks began after, so the main thread writes each beginning and end down here.
 */
export class WorkBoard {
    readonly buffer: SharedArrayBuffer;
    private readonly bytes: Uint8Array;
    private readonly view: DataView;
    private readonly free = Array.from({ length: SLOTS }, (_, i) => SLOTS - 1 - i);
    private readonly encoder = new TextEncoder();
    private lastAt = 0;

    constructor(buffer = new SharedArrayBuffer(SLOTS * SLOT_BYTES)) {
        this.buffer = buffer;
        this.bytes = new Uint8Array(buffer);
        this.view = new DataView(buffer);
    }

    /* Runs the work and answers what it answers. Past `SLOTS` at once it runs without being written down. */
    track<Result>(label: string, run: () => Result): Result {
        const slot = this.free.pop();

        if (slot === undefined) {
            return run();
        }

        const offset = slot * SLOT_BYTES;
        const end = (): void => {
            this.bytes[offset + TIME_BYTES] = FREE;
            this.free.push(slot);
        };

        const now = Date.now();
        // Work often begins other work within the millisecond, and the later one has to sort as the newer.
        this.lastAt = now === Math.floor(this.lastAt) ? this.lastAt + 0.001 : now;
        this.view.setFloat64(offset, this.lastAt);
        this.bytes[offset + TIME_BYTES + 1] = this.encoder.encodeInto(label, this.bytes.subarray(offset + TIME_BYTES + 2, offset + SLOT_BYTES)).written;
        this.bytes[offset + TIME_BYTES] = HOLDS_THREAD;

        let result: Result;

        try {
            result = run();
        } catch (e) {
            end();

            throw e;
        }

        if (result instanceof Promise) {
            this.bytes[offset + TIME_BYTES] = WAITS;
            void result.then(end, end);
        } else {
            end();
        }

        return result;
    }

    /* Newest first. */
    open(): OpenWork[] {
        const work: OpenWork[] = [];

        for (let offset = 0; offset < this.bytes.length; offset += SLOT_BYTES) {
            const kind = this.bytes[offset + TIME_BYTES];

            if (kind === FREE) {
                continue;
            }

            const start = offset + TIME_BYTES + 2;
            // A copy, since a decoder refuses shared memory.
            const label = new TextDecoder().decode(this.bytes.slice(start, start + this.bytes[offset + TIME_BYTES + 1]!));
            work.push({ label, at: this.view.getFloat64(offset), holdsThread: kind === HOLDS_THREAD });
        }

        return work.sort((left, right) => right.at - left.at);
    }
}

export const daemonWork = new WorkBoard();

/* Writes the work down for the hang watchdog while it runs. The label is a fixed word of the daemon, never something of a person. */
export function trackWork<Result>(label: string, run: () => Result): Result {
    return daemonWork.track(label, run);
}
