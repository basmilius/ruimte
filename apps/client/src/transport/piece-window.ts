const SHRINK = 0.75;

/*
 * How many pieces of a transfer are on their way. A fixed number leaves a line to a machine far away idle
 * between two pieces, and a large one fills the queue of a slow line that something else waits behind. So
 * it grows while a piece takes about as long as the fastest one did, and shrinks once pieces wait for each other
 * for longer than `waitMs`.
 */
export class PieceWindow {
    size: number;
    private readonly min: number;
    private readonly max: number;
    private readonly waitMs: number;
    private readonly now: () => number;
    private fastest = Infinity;
    private took = 0;
    private landed = 0;
    private full = false;

    constructor(size: number, max: number, waitMs: number, now: () => number = () => performance.now()) {
        this.size = size;
        this.min = size;
        this.max = max;
        this.waitMs = waitMs;
        this.now = now;
    }

    /* A piece leaves; what it answers is called once the piece landed. */
    send(): () => void {
        const sentAt = this.now();

        return () => this.land(this.now() - sentAt);
    }

    private land(ms: number): void {
        this.fastest = Math.min(this.fastest, ms);
        this.took += ms;
        this.landed += 1;

        if (this.landed < this.size) {
            return;
        }

        const waited = this.took / this.landed - this.fastest;
        this.took = 0;
        this.landed = 0;

        if (waited > this.waitMs) {
            this.full = true;
            this.size = Math.max(this.min, Math.floor(this.size * SHRINK));
        } else {
            this.size = Math.min(this.max, this.full ? this.size + 1 : this.size * 2);
        }
    }
}
