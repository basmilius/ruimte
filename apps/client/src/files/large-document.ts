import { BYTES_CHUNK_MAX, type FsLineIndexResult } from '@ruimte/contracts';
import { readPiece } from '@/transport-api/piece';
import { isConnectionError, TransportError, type Transport } from '@/transport-api/transport';

type Requester = Pick<Transport, 'request' | 'readBytes'>;

// A line is drawn up to here; a page stalls on laying out a line of megabytes.
export const LINE_MAX_CHARS = 10_000;

// UTF-8 takes at most three bytes for a UTF-16 unit.
const LINE_MAX_BYTES = LINE_MAX_CHARS * 3;

// About how many blocks a file is split into, which bounds what its index costs whatever its size.
const BLOCKS = 8192;
const BLOCK_MIN_BYTES = 64 * 1024;

// Around twenty screens of a log, on both sides of the one in sight.
const HELD_BLOCKS = 24;

// Two, so scrolling past blocks never leaves the one that is wanted now behind a queue.
const READS_AT_ONCE = 2;

/* What is known of the lines so far: a block per mark, which starts at a byte and a line. */
interface Index {
    stride: number;
    offsets: number[];
    lines: number[];
    breaks: number;
    next: number;
    check?: string;
}

interface Block {
    lines: string[];

    /* Where its bytes ended, so the last block of a log that grew is read again. */
    end: number;
}

export interface LargeSnapshot {
    /* Zero until the first piece was counted. */
    lineCount: number;
    counted: boolean;
    failure: string | null;

    /* A line by its number from zero, or null while it is not here. A new function for every change, or a compiled component keeps the lines it drew first. */
    line(number: number): string | null;
}

function emptyIndex(size: number): Index {
    return { stride: Math.max(BLOCK_MIN_BYTES, Math.ceil(size / BLOCKS)), offsets: [0], lines: [0], breaks: 0, next: 0 };
}

function extended(index: Index, piece: FsLineIndexResult): Index {
    return {
        stride: index.stride,
        offsets: index.offsets.concat(piece.offsets),
        lines: index.lines.concat(piece.lines.map((line) => index.breaks + line)),
        breaks: index.breaks + piece.breaks,
        next: piece.next,
        check: piece.check
    };
}

/*
 * A text file of any size, read a block at a time. The machine counts its lines piece by piece, and what
 * was counted shows while the rest goes on. Only the blocks in sight and those around them are held.
 */
export class LargeDocument {
    private readonly transport: Requester;
    private readonly path: string;
    private index: Index;
    private size: number;
    private mtime: number;
    private snapshot: LargeSnapshot = { lineCount: 0, counted: false, failure: null, line: () => null };
    private readonly blocks = new Map<number, Block>();
    private readonly reading = new Set<number>();
    private wanted: number[] = [];
    private readonly listeners = new Set<() => void>();
    private run = 0;

    /* Goes up when the file was counted anew, after which a block number means other bytes. */
    private edition = 0;

    constructor(transport: Requester, path: string, read: { size: number; mtime: number }) {
        this.transport = transport;
        this.path = path;
        this.size = read.size;
        this.mtime = read.mtime;
        this.index = emptyIndex(read.size);
    }

    // Arrow functions, since React calls these two without the document.
    readonly subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);

        return () => this.listeners.delete(listener);
    };

    readonly current = (): LargeSnapshot => this.snapshot;

    /* Counts on from where it is, also after the link came back. */
    async count(): Promise<void> {
        this.run += 1;
        await this.countInto(this.index, this.run);
    }

    /* The file as the machine last read it. A log that grew keeps what is known of it; any other change counts it anew. */
    async follow(read: { size: number; mtime: number }): Promise<void> {
        if (read.size === this.size && read.mtime === this.mtime) {
            return;
        }

        const grew = read.size > this.size;
        this.size = read.size;
        this.mtime = read.mtime;

        if (grew) {
            await this.count();
        } else {
            await this.recount();
        }
    }

    /* Stops counting, and drops the blocks that are still on their way. */
    stop(): void {
        this.run += 1;
        this.wanted = [];
    }

    private line(number: number): string | null {
        const block = this.blockOf(number);

        return this.blocks.get(block)?.lines[number - this.index.lines[block]!] ?? null;
    }

    /* Reads what is missing of these lines. */
    want(first: number, end: number): void {
        const from = this.blockOf(first);
        const to = this.blockOf(Math.max(end - 1, first));
        this.wanted = Array.from({ length: to - from + 1 }, (_, i) => from + i);

        for (const block of this.wanted) {
            this.touch(block);
        }

        this.readNext();
    }

    private publish(change: Partial<Omit<LargeSnapshot, 'line'>> = {}): void {
        this.snapshot = { ...this.snapshot, ...change, line: (number) => this.line(number) };

        for (const listener of [...this.listeners]) {
            listener();
        }
    }

    private async recount(): Promise<void> {
        this.run += 1;
        await this.countInto(emptyIndex(this.size), this.run);
    }

    /* Counts `from` to its end. An index that starts over replaces the one on screen once it is as far, so the lines in sight stay in place. */
    private async countInto(from: Index, run: number): Promise<void> {
        let index = from;

        try {
            do {
                const piece = await this.transport.request('fs.lineIndex', {
                    path: this.path,
                    offset: index.next,
                    mark: index.offsets.at(-1)!,
                    stride: index.stride,
                    ...(index.check === undefined ? {} : { check: index.check })
                });

                if (run !== this.run) {
                    return;
                }

                const onScreen = index === this.index;
                index = extended(index, piece);
                const counted = index.next >= piece.size;

                if (onScreen || counted || index.next >= this.index.next) {
                    if (!onScreen) {
                        this.blocks.clear();
                        this.edition += 1;
                    }

                    this.index = index;
                    this.publish({ lineCount: index.breaks + 1, counted, failure: null });
                }

                if (counted) {
                    return;
                }
            } while (run === this.run);
        } catch (error) {
            if (run !== this.run || isConnectionError(error)) {
                return;
            }

            if (error instanceof TransportError && error.code === 'changed') {
                await this.recount();

                return;
            }

            this.publish({ failure: error instanceof Error ? error.message : String(error) });
        }
    }

    /* The last block that starts at or before a line. */
    private blockOf(line: number): number {
        const { lines } = this.index;
        let low = 0;
        let high = lines.length - 1;

        while (low < high) {
            const middle = Math.ceil((low + high) / 2);

            if (lines[middle]! <= line) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }

        return low;
    }

    private endOf(block: number): number {
        return this.index.offsets[block + 1] ?? this.index.next;
    }

    /* Puts a block last in line to be dropped. */
    private touch(number: number): void {
        const block = this.blocks.get(number);

        if (block !== undefined) {
            this.blocks.delete(number);
            this.blocks.set(number, block);
        }
    }

    private readNext(): void {
        while (this.snapshot.failure === null && this.reading.size < READS_AT_ONCE) {
            const next = this.wanted.find((block) => !this.reading.has(block) && this.blocks.get(block)?.end !== this.endOf(block));

            if (next === undefined) {
                return;
            }

            this.reading.add(next);
            void this.read(next).then((read) => {
                this.reading.delete(next);

                if (read) {
                    this.readNext();
                }
            });
        }
    }

    /* Whether the block came in; one that failed is asked again with the next lines wanted. */
    private async read(block: number): Promise<boolean> {
        const { index, edition } = this;
        const end = this.endOf(block);
        const start = index.offsets[block]!;
        // Every line of a block starts within a stride of it, so past that only the rest of one long line follows.
        const stop = Math.min(end, start + index.stride + LINE_MAX_BYTES);

        try {
            const decoder = new TextDecoder();
            let text = '';

            for (let offset = start; offset < stop;) {
                const piece = await readPiece(this.transport, {
                    resource: { kind: 'file', path: this.path },
                    offset,
                    length: Math.min(BYTES_CHUNK_MAX, stop - offset)
                });

                if (piece.bytes.length === 0) {
                    break;
                }

                offset += piece.bytes.length;
                text += decoder.decode(piece.bytes, { stream: offset < stop });
            }

            if (this.edition !== edition) {
                return true;
            }

            const count = (index.lines[block + 1] ?? index.breaks + 1) - index.lines[block]!;
            const lines = text.split('\n', count).map((line) => line.replace(/\r$/, ''));
            this.blocks.delete(block);
            this.blocks.set(block, { lines, end });
            this.dropOldest();
            this.publish();

            return true;
        } catch (error) {
            if (!isConnectionError(error)) {
                this.publish({ failure: error instanceof Error ? error.message : String(error) });
            }

            return false;
        }
    }

    private dropOldest(): void {
        for (const block of this.blocks.keys()) {
            if (this.blocks.size <= HELD_BLOCKS) {
                return;
            }

            if (!this.wanted.includes(block)) {
                this.blocks.delete(block);
            }
        }
    }
}
