import { CodedError } from '@adecore/agents';
import { BYTES_READ_MAX_BYTES, type BytesReadHeader, type FsReadBytesPayload } from '@ruimte/contracts';
import { assertSameVersion, openJudged } from './judged-file.ts';
import { assertOpenGround, realRoots, rootOf, type WriteBoundary } from './write.ts';

class ReadBytesError extends CodedError<'too-large' | 'conflict' | 'bad-offset'> {}

/*
 * One piece of a regular file under `boundary`, judged on its real path, so a symlink inside the project reads only what
 * lies inside it too, and never `.git` or `.ruimte`. Every piece looks again, so the daemon holds nothing between two.
 */
export async function readBytesWithin(payload: FsReadBytesPayload, boundary: WriteBoundary): Promise<BytesReadHeader & { bytes: Uint8Array }> {
    const file = await openJudged(payload.path, payload.path, async (place) =>
        assertOpenGround(rootOf(await realRoots(boundary), place, payload.path), place, payload.path, 'read')
    );
    const { handle, stats: info, version, real } = file;

    try {
        if (info.size > BYTES_READ_MAX_BYTES) {
            throw new ReadBytesError('too-large', `${payload.path} is larger than ${BYTES_READ_MAX_BYTES} bytes`);
        }

        // A piece that names another version belongs to a file that was swapped or written in between.
        if (payload.version !== undefined && payload.version !== version) {
            throw new ReadBytesError('conflict', `${payload.path} changed while it was read`);
        }

        if (payload.offset > info.size) {
            throw new ReadBytesError('bad-offset', `Offset ${payload.offset} is past the end of a file of ${info.size} bytes`);
        }

        const bytes = new Uint8Array(Math.min(payload.length, info.size - payload.offset));
        let filled = 0;

        while (filled < bytes.byteLength) {
            const { bytesRead } = await handle.read(bytes, filled, bytes.byteLength - filled, payload.offset + filled);

            if (bytesRead === 0) {
                throw new ReadBytesError('conflict', `${payload.path} changed while it was read`);
            }

            filled += bytesRead;
        }

        await assertSameVersion(file, payload.path);

        return { mime: Bun.file(real).type || 'application/octet-stream', size: info.size, version, offset: payload.offset, bytes };
    } finally {
        await handle.close();
    }
}
