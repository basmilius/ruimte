interface Block {
    offset: number;
    bytes: Uint8Array;
}

/*
 * The output of one process that is not in a snapshot yet. It never holds more than `limit`: past
 * that the oldest goes, as it does from a terminal's scrollback, so a process is never held up by it.
 */
export class KeptOutput {
    private readonly limit: number;
    private blocks: Block[] = [];
    private start = 0;
    private stop = 0;

    constructor(limit: number) {
        this.limit = limit;
    }

    get from(): number {
        return this.start;
    }

    get end(): number {
        return this.stop;
    }

    /* Everything held, oldest first. */
    all(): readonly Block[] {
        return this.blocks;
    }

    add(bytes: Uint8Array): Block {
        const block = { offset: this.stop, bytes };
        this.blocks.push(block);
        this.stop += bytes.length;

        while (this.stop - this.start > this.limit && this.blocks.length > 1) {
            this.blocks.shift();
            this.start = this.blocks[0]!.offset;
        }

        return block;
    }

    dropUpTo(offset: number): void {
        const to = Math.min(offset, this.stop);

        if (to <= this.start) {
            return;
        }

        this.start = to;
        this.blocks = this.blocks.flatMap((block) => {
            if (block.offset >= to) {
                return [block];
            }

            // A copy, so the part that went does not stay in memory behind the part that is left.
            return block.offset + block.bytes.length > to ? [{ offset: to, bytes: block.bytes.slice(to - block.offset) }] : [];
        });
    }
}
