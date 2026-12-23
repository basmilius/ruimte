import { constants } from 'node:fs';
import { open, realpath, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import { holdsMachineHome, isMachineStatePath, type MachineHomePolicy } from '../disk/machine-home.ts';
import { realOrNull, realOrSelf } from '../disk/real-path.ts';
import { MAX_FILE_BYTES } from './grep-lines.ts';
import { isRepositoryState } from './project-state.ts';

// Windows has neither flag; there the check on the opened file below is all the guard.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const BINARY_PREFIX = 1024;
const READ_CHUNK_BYTES = 64 * 1024;

/* Where a search runs: the folder as asked for and as it really is, and the home it stays out of. */
export interface SearchRoot {
    cwd: string;
    realCwd: string;
    policy: MachineHomePolicy;
    /* Whether it passes by `.git` and `.ruimte` too, as a search for an extension does. A flag, since the root crosses to the worker. */
    stateClosed: boolean;
}

export async function searchRoot(cwd: string, policy: MachineHomePolicy, stateClosed = false): Promise<SearchRoot> {
    const lexical = resolve(cwd);
    return { cwd: lexical, realCwd: await realOrSelf(lexical), policy, stateClosed };
}

/* Whether a place on disk is closed to this search, wherever the name that led there stands. */
function isClosedPlace(root: SearchRoot, real: string): boolean {
    return isMachineStatePath(root.policy, real) || (root.stateClosed && isRepositoryState(relative(root.realCwd, real).split(sep).join('/')));
}

/* Whether the folder searched holds the machine's home or lies in it. Elsewhere no name under it can be the machine's by its spelling alone. */
export function meetsMachineHome({ cwd, realCwd, policy }: SearchRoot): boolean {
    return [cwd, realCwd].some((folder) => holdsMachineHome(policy, folder) || policy.homes.some((home) => isWithin(home, folder)));
}

/* Whether a listed name may be named at all, judged before anything under it is read. */
export function isOpenName(root: SearchRoot, path: string): boolean {
    return !isMachineStatePath(root.policy, join(root.cwd, path)) && !isClosedPlace(root, join(root.realCwd, path));
}

/*
 * Whether a listed name may be named, judged on where it leads now as well. A name that no longer
 * leads anywhere fails, so one seen through a folder that was a link for a moment is not handed out.
 */
export async function isOpenPath(root: SearchRoot, path: string): Promise<boolean> {
    if (!isOpenName(root, path)) {
        return false;
    }
    const real = await realOrNull(join(root.cwd, path));
    return real !== null && !isClosedPlace(root, real);
}

/*
 * The text of a listed file, or null for one a search passes by. The file is opened first and judged
 * after: on the place it really has, inside the folder searched and outside the machine's state, and
 * on being the very file that was opened. A folder above it swapped for a link at any moment fails
 * closed, since the opened file and the one its path leads to now are then two files.
 */
export async function readSearchable(root: SearchRoot, path: string, afterOpen?: () => Promise<void>): Promise<string | null> {
    if (!isOpenName(root, path)) {
        return null;
    }
    const full = join(root.cwd, path);
    const handle = await open(full, OPEN_FLAGS).catch(() => null);
    if (handle === null) {
        return null;
    }
    try {
        await afterOpen?.();
        const opened = await handle.stat({ bigint: true });
        if (!opened.isFile() || opened.size > BigInt(MAX_FILE_BYTES)) {
            return null;
        }
        const real = await realpath(full);
        const there = await stat(real, { bigint: true });
        if (there.dev !== opened.dev || there.ino !== opened.ino || !isWithin(root.realCwd, real) || isClosedPlace(root, real)) {
            return null;
        }

        let buffer = Buffer.allocUnsafe(BINARY_PREFIX);
        let total = 0;

        while (true) {
            if (total === buffer.byteLength) {
                // Only text pays for the full size. Leave one byte to detect growth and double if stat is already behind.
                const capacity = Math.min(MAX_FILE_BYTES + 1, Math.max(Number(opened.size) + 1, total * 2));
                const larger = Buffer.allocUnsafe(capacity);
                larger.set(buffer);
                buffer = larger;
            }

            const length = Math.min(READ_CHUNK_BYTES, buffer.byteLength - total);
            const { bytesRead } = await handle.read({ buffer, offset: total, length, position: total });

            if (bytesRead === 0) {
                break;
            }

            if (total < BINARY_PREFIX && buffer.subarray(total, total + bytesRead).includes(0)) {
                return null;
            }

            total += bytesRead;
            if (total > MAX_FILE_BYTES) {
                return null;
            }
        }

        const content = buffer.toString('utf8', 0, total);

        // A NUL near the start marks binary. Decoded text also catches one that Unicode pushed past the byte prefix.
        return content.slice(0, BINARY_PREFIX).includes('\0') ? null : content;
    } catch {
        return null;
    } finally {
        await handle.close();
    }
}
