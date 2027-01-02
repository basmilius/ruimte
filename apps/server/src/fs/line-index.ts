import { open, type FileHandle } from 'node:fs/promises';
import { CodedError } from '@adecore/agents';
import { FS_SCAN_MAX_BYTES, type FsLineIndexPayload, type FsLineIndexResult } from '@ruimte/contracts';

type LineIndexErrorCode = 'changed';

class LineIndexError extends CodedError<LineIndexErrorCode> {}

const LINE_BREAK = 0x0a;

// Read and counted between two turns of the event loop, so a scan never holds up a terminal for longer than about a millisecond.
const PIECE_BYTES = 1024 * 1024;

const CHECK_BYTES = 4096;

/* What stands right before `offset`. A log that only grew still has it there; a file written anew almost never does. */
async function checkOf(handle: FileHandle, offset: number): Promise<string> {
    const start = Math.max(0, offset - CHECK_BYTES);
    const { buffer, bytesRead } = await handle.read(Buffer.allocUnsafe(offset - start), 0, offset - start, start);

    return Bun.hash(buffer.subarray(0, bytesRead)).toString(16);
}

export async function indexLines(payload: FsLineIndexPayload, scanBytes = FS_SCAN_MAX_BYTES): Promise<FsLineIndexResult> {
    const handle = await open(payload.path, 'r');

    try {
        const { size } = await handle.stat();

        if (payload.offset > size || (payload.check !== undefined && payload.check !== (await checkOf(handle, payload.offset)))) {
            throw new LineIndexError('changed', 'That file changed');
        }

        const end = Math.min(size, payload.offset + scanBytes);
        const buffer = Buffer.allocUnsafe(Math.min(PIECE_BYTES, Math.max(end - payload.offset, 1)));
        const offsets: number[] = [];
        const lines: number[] = [];
        let { mark, offset } = payload;
        let breaks = 0;

        while (offset < end) {
            const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - offset), offset);

            if (bytesRead === 0) {
                throw new LineIndexError('changed', 'That file changed');
            }

            for (let i = 0; i < bytesRead; i += 1) {
                if (buffer[i] !== LINE_BREAK) {
                    continue;
                }

                breaks += 1;

                const start = offset + i + 1;

                if (start - mark >= payload.stride) {
                    offsets.push(start);
                    lines.push(breaks);
                    mark = start;
                }
            }

            offset += bytesRead;
        }

        return { size, next: offset, breaks, offsets, lines, check: await checkOf(handle, offset) };
    } finally {
        await handle.close();
    }
}
