import { lstat } from 'node:fs/promises';
import { planCreate } from './create.ts';
import { ReadError, fileVersion, versionOfStats } from './read.ts';
import { WriteError, assertOpenGround, openError, openForSave, realEntryPath, realRoots, rootOf, saves, type WriteBoundary } from './write.ts';

/*
 * Bytes over a file, or a new file with its folders, inside the boundary and outside `.git` and `.ruimte`. Nothing is
 * sniffed, so a file that is no text is written too. With `expectedVersion` only over the file a read named that
 * version of, never a new one. Over a file it writes in place, so the inode, its mode and its hard links stay. Answers
 * the version it wrote.
 */
export async function saveFile(path: string, bytes: Uint8Array, boundary: WriteBoundary, expectedVersion?: string): Promise<string> {
    const entry = await lstat(path).catch(() => null);

    if (entry === null) {
        if (expectedVersion !== undefined) {
            throw new WriteError('stale', 'That file is no longer there');
        }

        await (await planCreate({ path, kind: 'file', bytes }, boundary)).run();

        return (await fileVersion(path)).version;
    }

    if (entry.isSymbolicLink()) {
        throw new ReadError('not-a-file', 'That path is a symbolic link. Ruimte does not write through links.');
    }

    if (!entry.isFile()) {
        throw new ReadError('not-a-file', 'That path is not a file');
    }

    const real = await realEntryPath(path);

    if (real === null) {
        throw new ReadError('not-found', 'That file is not there');
    }

    assertOpenGround(rootOf(await realRoots(boundary), real, path), real, path, 'written', boundary.closed);

    return await saves.run(`${entry.dev}:${entry.ino}`, async () => {
        const handle = await openForSave(real).catch((e: unknown) => {
            throw openError(e, path);
        });

        try {
            const opened = await handle.stat();

            // Another inode is a file swapped in under the name after the checks above.
            if (opened.dev !== entry.dev || opened.ino !== entry.ino || (expectedVersion !== undefined && versionOfStats(opened) !== expectedVersion)) {
                throw new WriteError('stale', 'That file changed on disk since it was read');
            }

            await handle.writeFile(bytes);
            await handle.truncate(bytes.length);

            let written = await handle.stat();

            // A write within the clock's grain could keep the version, and a second write against it would pass as fresh.
            if (versionOfStats(written) === versionOfStats(opened)) {
                await handle.utimes(written.atime, new Date(Math.floor(opened.mtimeMs) + 1));
                written = await handle.stat();
            }

            return versionOfStats(written);
        } finally {
            await handle.close();
        }
    });
}
