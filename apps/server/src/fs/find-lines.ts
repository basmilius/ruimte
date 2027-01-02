import type { FileHandle } from 'node:fs/promises';
import type { FsFindInFileMatch, FsFindInFileResult } from '@ruimte/contracts';

const LINE_BREAK = 0x0a;
const PIECE_BYTES = 1024 * 1024;

// Of a longer line only the start is searched, or a file that is one line would be held in memory whole.
const LINE_MAX_BYTES = 1024 * 1024;

// A single letter hits a minified line many times, and nobody steps through those.
const LINE_MAX_MATCHES = 1000;

function matchesIn(text: string, pattern: RegExp, line: number): FsFindInFileMatch[] {
    const found: FsFindInFileMatch[] = [];
    pattern.lastIndex = 0;

    for (let hit = pattern.exec(text); hit !== null && found.length < LINE_MAX_MATCHES; hit = pattern.exec(text)) {
        if (hit[0].length === 0) {
            pattern.lastIndex += 1;
            continue;
        }

        found.push({ line, column: hit.index, length: hit[0].length });
    }

    return found;
}

/* Where the line after the first `count` line breaks of `bytes` starts. */
function afterBreaks(bytes: Buffer, count: number): number {
    let at = 0;

    for (let i = 0; i < count; i += 1) {
        at = bytes.indexOf(LINE_BREAK, at) + 1;
    }

    return at;
}

/*
 * Every hit of a global `pattern` from the line at `offset` on, line by line, so `^`, `$` and a hit mean the
 * same here as in the editor. It stops at the first line past `scanBytes` or past `limit` hits.
 */
export async function findLines(handle: FileHandle, pattern: RegExp, offset: number, limit: number, scanBytes: number): Promise<FsFindInFileResult> {
    const { size } = await handle.stat();
    const matches: FsFindInFileMatch[] = [];
    let breaks = 0;
    let at = offset;
    // Bytes of a line whose end was not read yet, and whether what follows of it is passed over.
    let rest = Buffer.alloc(0);
    let skipping = false;

    /* Searches whole lines, and answers how many of them it took before the limit. */
    const search = (bytes: Buffer): number => {
        // A decoder of its own per block, since only the first one of a file may drop a byte order mark.
        const text = new TextDecoder().decode(bytes);
        let start = 0;
        let taken = 0;

        while (start < text.length && matches.length < limit) {
            const end = text.indexOf('\n', start);
            const stop = end === -1 ? text.length : end;
            const line = text.slice(start, text[stop - 1] === '\r' && stop > start ? stop - 1 : stop);
            matches.push(...matchesIn(line, pattern, breaks + taken));

            if (end === -1) {
                return taken;
            }

            taken += 1;
            start = end + 1;
        }

        return taken;
    };

    while (at < size) {
        const length = Math.min(PIECE_BYTES, size - at);
        const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(length), 0, length, at);

        if (bytesRead === 0) {
            break;
        }

        const piece = buffer.subarray(0, bytesRead);
        const lastBreak = piece.lastIndexOf(LINE_BREAK);
        at += bytesRead;

        if (lastBreak === -1) {
            if (!skipping) {
                rest = Buffer.concat([rest, piece]);
                skipping = rest.length > LINE_MAX_BYTES;
            }

            continue;
        }

        const block = Buffer.concat([rest, piece.subarray(skipping ? piece.indexOf(LINE_BREAK) : 0, lastBreak + 1)]);
        const taken = search(block);
        breaks += taken;

        if (matches.length >= limit) {
            // Counted back from the end, since the block misses the middle of a line that was too long.
            const untaken = block.length - afterBreaks(block, taken);

            return { size, matches, next: at - (bytesRead - lastBreak - 1) - untaken, breaks };
        }

        rest = piece.subarray(lastBreak + 1);
        skipping = false;

        if (at - offset >= scanBytes) {
            return { size, matches, next: at - rest.length, breaks };
        }
    }

    search(rest);

    return { size, matches, next: size, breaks };
}
