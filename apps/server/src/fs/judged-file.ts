import { constants, type Stats } from 'node:fs';
import { open, realpath, stat, type FileHandle } from 'node:fs/promises';
import { CodedError } from '@adecore/agents';
import { versionOfStats } from './read.ts';

// Windows has no `O_NONBLOCK`; elsewhere a FIFO named like a file never holds a read open.
const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0);

export class JudgedFileError extends CodedError<'not-found' | 'not-a-file' | 'conflict'> {}

export interface JudgedFile {
    handle: FileHandle;
    stats: Stats;
    version: string;
    /* The place it really has, past every link. */
    real: string;
}

function changed(path: string): JudgedFileError {
    return new JudgedFileError('conflict', `${path} changed while it was read`);
}

/*
 * A file opened first and judged after: on the place it really has, and on being the very file its path leads to now. A
 * folder above it swapped for a link at any moment fails closed, since the opened file and the one its path leads to are
 * then two files, so the bytes read from the handle are the ones that were judged. `judge` throws for a place that is
 * closed to whoever asks, and `path` is how that one named the file. The caller closes the handle.
 */
export async function openJudged(full: string, path: string, judge: (real: string) => Promise<void>): Promise<JudgedFile> {
    const handle = await open(full, READ_FLAGS).catch(async (e: NodeJS.ErrnoException) => {
        const real = e.code === 'ENOENT' ? null : await realpath(full).catch(() => null);

        // One that is there and cannot be opened says so only to who may know of the place.
        if (real !== null) {
            await judge(real);

            throw e;
        }

        throw new JudgedFileError('not-found', `${path} is not there`);
    });

    try {
        const stats = await handle.stat();
        const real = await realpath(full).catch(() => null);
        const there = real === null ? null : await stat(real).catch(() => null);

        if (real === null || there?.dev !== stats.dev || there.ino !== stats.ino) {
            throw changed(path);
        }

        await judge(real);

        if (!stats.isFile()) {
            throw new JudgedFileError('not-a-file', `${path} is not a file`);
        }

        return { handle, stats, version: versionOfStats(stats), real };
    } catch (e) {
        await handle.close();

        throw e;
    }
}

/* After the last byte: a write in place while it was read leaves bytes that are not of the version that was taken before them. */
export async function assertSameVersion({ handle, version }: Pick<JudgedFile, 'handle' | 'version'>, path: string): Promise<void> {
    if (versionOfStats(await handle.stat()) !== version) {
        throw changed(path);
    }
}
