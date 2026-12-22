import { randomUUID } from 'node:crypto';
import { close, constants, fchmod, fdatasync, write, type Stats } from 'node:fs';
import { link, lstat, open, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { CodedError } from '@adecore/agents';
import { KeyedSerializer } from '@adecore/utils/async';
import type { FsWriteBytesStartPayload, FsWriteResult } from '@ruimte/contracts';
import { bestEffort } from '../best-effort.ts';
import { withCreateParent } from './create-parent.ts';
import { deepestExisting } from './create.ts';
import { versionOfStats } from './read.ts';
import { assertOpenGround, inTurnOfFile, realRoots, rootOf, type WriteBoundary } from './write.ts';

type ByteWriteErrorCode = 'bad-path' | 'exists' | 'conflict' | 'not-a-file' | 'not-a-directory' | 'not-writable';

class ByteWriteError extends CodedError<ByteWriteErrorCode> {}

const writeTo = promisify(write);
const syncData = promisify(fdatasync);
const closeDescriptor = promisify(close);
const changeMode = promisify(fchmod);

/* Keyed on the real target, so two of Ruimte's own uploads to one name take turns at the check before they publish. */
const publishes = new KeyedSerializer();

/* The state of a file the upload found at its start, which it may replace only while the file is still that one. */
interface FoundFile {
    readonly dev: number;
    readonly ino: number;
    readonly size: number;
    readonly mtimeMs: number;
    readonly ctimeMs: number;
    readonly mode: number;
}

/* An upload's target as the start judged it: the path a client named, whether it replaces, and the file that was there. */
export interface ByteWrite {
    readonly path: string;
    readonly within: string;
    readonly replace: boolean;
    readonly found: FoundFile | null;
}

interface Place {
    readonly target: string;
    // The target under the real path of the folders above it.
    readonly real: string;
    readonly root: string;
    readonly parents: string[];
    readonly found: FoundFile | null;
}

function foundOf(entry: Stats | null): FoundFile | null {
    return entry === null ? null : { dev: entry.dev, ino: entry.ino, size: entry.size, mtimeMs: entry.mtimeMs, ctimeMs: entry.ctimeMs, mode: entry.mode };
}

function sameFile(left: FoundFile | null, right: FoundFile | null): boolean {
    if (left === null || right === null) {
        return left === right;
    }

    return left.dev === right.dev && left.ino === right.ino && left.size === right.size && left.mtimeMs === right.mtimeMs;
}

/*
 * Where a path lands, judged on real paths: inside the boundary and outside `.git` and `.ruimte`, and either free or a
 * regular file. A link at the name itself is never written through, so swapping one in is refused rather than followed.
 */
async function locate(path: string, boundary: WriteBoundary): Promise<Place> {
    if (!isAbsolute(path) || path.includes('\0')) {
        throw new ByteWriteError('bad-path', 'The path must be absolute');
    }

    const target = resolve(path);

    if ((await lstat(target).catch(() => null))?.isSymbolicLink()) {
        throw new ByteWriteError('not-a-file', `${target} is a symbolic link. Ruimte does not write through links.`);
    }

    const { base, missing } = await deepestExisting(target);
    const real = join(base, ...missing);
    const root = rootOf(await realRoots(boundary), real, target);

    assertOpenGround(root, real, target, 'written', boundary.closed);

    const entry = await lstat(real).catch(() => null);

    if (entry !== null && !entry.isFile()) {
        throw new ByteWriteError('not-a-file', `${target} is not a file`);
    }

    return { target, real, root, parents: relative(root, dirname(real)).split(sep).filter(Boolean), found: foundOf(entry) };
}

/* Judges the target of a byte upload at its start, and notes the file it would replace. */
export async function planByteWrite(payload: Omit<FsWriteBytesStartPayload, 'size'>, boundary: WriteBoundary): Promise<ByteWrite> {
    const { target, found } = await locate(payload.path, boundary);
    const { expectedVersion } = payload;
    const replace = payload.replace === true || expectedVersion !== undefined;

    if (expectedVersion !== undefined && (found === null || versionOfStats(found) !== expectedVersion)) {
        throw new ByteWriteError('conflict', `${target} is no longer the file that was read`);
    }

    if (found !== null && !replace) {
        throw new ByteWriteError('exists', `${target} is already there`);
    }

    return { path: target, within: payload.within, replace, found };
}

/* Holds a target to the file the start found: any other file there now, or none where one was, is a change in between. */
function assertUnchanged(write: ByteWrite, now: FoundFile | null): void {
    if (sameFile(write.found, now)) {
        return;
    }

    if (write.found === null && !write.replace) {
        throw new ByteWriteError('exists', `${write.path} is already there`);
    }

    throw new ByteWriteError('conflict', `${write.path} changed while the bytes were on their way`);
}

function failure(e: unknown, path: string): unknown {
    if (e instanceof CodedError) {
        return e;
    }

    const code = (e as NodeJS.ErrnoException).code;

    if (code === 'EEXIST') {
        return new ByteWriteError('exists', `${path} is already there`);
    }

    if (code === 'ESTALE' || code === 'ELOOP' || code === 'ENOENT') {
        return new ByteWriteError('conflict', `A folder of ${path} changed while the bytes were on their way`);
    }

    if (code === 'ENOTDIR') {
        return new ByteWriteError('not-a-directory', `A part of ${path} is a file, not a folder`);
    }

    if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOTSUP') {
        return new ByteWriteError('not-writable', `${path} cannot be written`);
    }

    if (code === 'ENAMETOOLONG' || code === 'EINVAL') {
        return new ByteWriteError('bad-path', `${path} is not a name this machine can store`);
    }

    return e;
}

async function writeAll(descriptor: number, bytes: Uint8Array): Promise<void> {
    let offset = 0;

    while (offset < bytes.byteLength) {
        const { bytesWritten } = await writeTo(descriptor, bytes, offset, bytes.byteLength - offset, offset);

        offset += bytesWritten;
    }
}

/*
 * Moves a finished file into a name that was free at the start. A hard link makes it there only while the name is still
 * free. A volume without hard links has the name claimed with an empty file first, which fails on one that is there, so
 * the rename only ever replaces that claim and never a file of another program.
 */
export async function publishNew(temporary: string, real: string, hardLink: typeof link = link): Promise<void> {
    try {
        await hardLink(temporary, real);
    } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;

        if (code !== 'ENOTSUP' && code !== 'ENOSYS' && code !== 'EPERM' && code !== 'EXDEV') {
            throw e;
        }

        await (await open(real, 'wx')).close();

        try {
            await rename(temporary, real);
        } catch (failed) {
            await bestEffort('fs.byteUpload.claim', rm(real, { force: true }));
            throw failed;
        }
    }
}

/* What a published upload is on the disk, with the version a later write of it names. */
type WrittenBytes = FsWriteResult & { version: string };

/*
 * Publishes the bytes of an upload at the commit, against a boundary the client has now: the target is judged again on
 * real paths and still has to be the file, or the free name, the start found. The bytes go to a file of their own beside
 * the target, made with `O_EXCL` through folders opened without following links, and only a whole file takes the name,
 * so a failure at any step leaves what was there as it was. Missing folders are made.
 */
export async function publishBytes(
    write: ByteWrite,
    bytes: Uint8Array,
    boundary: WriteBoundary,
    noFollow: number = constants.O_NOFOLLOW ?? 0
): Promise<WrittenBytes> {
    const place = await locate(write.path, boundary);

    assertUnchanged(write, place.found);

    const rootInfo = await stat(place.root);
    const name = `.ruimte-${randomUUID()}.part`;
    let temporary: string | null = null;

    try {
        const descriptor = withCreateParent(place.root, rootInfo, place.parents, (folder) =>
            folder.open(name, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow, 0o644)
        );

        temporary = join(dirname(place.real), name);

        try {
            if (write.found !== null) {
                await changeMode(descriptor, write.found.mode & 0o777);
            }

            await writeAll(descriptor, bytes);
            // The name moves over only once the bytes under it are on the disk, so a crash leaves the old file, not an empty one.
            await syncData(descriptor);
        } finally {
            await closeDescriptor(descriptor);
        }

        const written = temporary;
        const found = write.found;

        const publish = async (): Promise<WrittenBytes> => {
            assertUnchanged(write, foundOf(await lstat(place.real).catch(() => null)));

            if (found === null) {
                await publishNew(written, place.real);
                // The other name of a linked file goes before its version is taken, since losing it moves the inode's change time.
                await bestEffort('fs.byteUpload.link', rm(written, { force: true }));
            } else {
                await rename(written, place.real);
            }

            const published = await lstat(place.real);

            return { size: published.size, mtime: Math.round(published.mtimeMs), version: versionOfStats(published) };
        };

        return await publishes.run(place.real, () => (found === null ? publish() : inTurnOfFile(found, publish)));
    } catch (e) {
        throw failure(e, place.target);
    } finally {
        if (temporary !== null) {
            // After a link the name it was written under is still there, and after a failure the whole file is.
            await bestEffort('fs.byteUpload.cleanup', rm(temporary, { force: true }));
        }
    }
}
