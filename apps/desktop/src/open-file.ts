import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename } from 'node:path';
import { pickFileProblem } from '@ruimte/contracts/extension-client';
import type { OpenedFile, OpenFileRequest } from '@ruimte/desktop-bridge';

const READ_PIECE = 1024 * 1024;

interface DialogFilter {
    name: string;
    extensions: string[];
}

/* The page's request as the shell takes it, held to the rule `host.pickFile` throws for, since the page is not trusted to have. */
export function parseOpenFileRequest(value: unknown): Required<OpenFileRequest> {
    const problem = pickFileProblem(value);

    if (problem !== null || typeof value !== 'object' || value === null) {
        throw new Error(problem ?? 'A file is picked with a request');
    }

    return { extensions: [...((value as OpenFileRequest).extensions ?? [])] };
}

/* One filter of the extensions asked for; none shows every file. */
export function openFileFilters(extensions: readonly string[]): DialogFilter[] {
    return extensions.length === 0 ? [] : [{ name: extensions.map((extension) => extension.toUpperCase()).join(', '), extensions: [...extensions] }];
}

function errorCode(error: unknown): string | undefined {
    return (error as NodeJS.ErrnoException | null)?.code;
}

function linkOrSpecial(error: unknown): boolean {
    const code = errorCode(error);

    // O_NOFOLLOW answers ELOOP on macOS and Linux and EMLINK on FreeBSD for a resolved path that became a link.
    return code === 'ELOOP' || code === 'EMLINK' || code === 'ENXIO';
}

/* A file the shell may not read, or one that went between the dialog and the read: the person's to fix, no failure of the shell. */
function unreadable(error: unknown): boolean {
    const code = errorCode(error);

    return code === 'EACCES' || code === 'EPERM' || code === 'ENOENT' || code === 'ENOTDIR';
}

/*
 * The file at the path a dialog gave, read once: only a regular file, and never more than `limit` bytes. Picking a link
 * is the person's choice of its target, so the path is resolved once and the target read, never through a link that
 * appears there after. The size is checked before the read and again as it runs, so a file that grows meanwhile is
 * refused, not cut.
 */
export async function readPickedFile(path: string, limit: number, resolve: (path: string) => Promise<string> = realpath): Promise<OpenedFile> {
    const name = basename(path);

    try {
        return await readRegularFile(await resolve(path), path, limit);
    } catch (error) {
        if (unreadable(error)) {
            return { kind: 'unreadable', name };
        }

        throw error;
    }
}

/* The resolved path is what is read; the picked one is what the person knows the file by. */
async function readRegularFile(resolved: string, picked: string, limit: number): Promise<OpenedFile> {
    const name = basename(picked);
    const before = await lstat(resolved);

    if (!before.isFile()) {
        return { kind: 'not-a-file', name };
    }

    if (before.size > limit) {
        return { kind: 'too-large', name, limit };
    }

    // The path can become a link or a pipe after the check; the flags refuse a link and keep a pipe from blocking the open.
    const handle = await open(resolved, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch((error: unknown) => {
        if (linkOrSpecial(error)) {
            return null;
        }

        throw error;
    });

    if (handle === null) {
        return { kind: 'not-a-file', name };
    }

    try {
        const opened = await handle.stat();

        if (!opened.isFile()) {
            return { kind: 'not-a-file', name };
        }

        if (opened.size > limit) {
            return { kind: 'too-large', name, limit };
        }

        const pieces: Buffer[] = [];
        let total = 0;

        for (;;) {
            const piece = Buffer.alloc(Math.min(READ_PIECE, limit + 1 - total));
            const { bytesRead } = await handle.read(piece, 0, piece.length, null);

            if (bytesRead === 0) {
                break;
            }

            total += bytesRead;

            if (total > limit) {
                return { kind: 'too-large', name, limit };
            }

            pieces.push(piece.subarray(0, bytesRead));
        }

        return { kind: 'file', name, path: picked, bytes: new Uint8Array(Buffer.concat(pieces, total)) };
    } finally {
        await handle.close();
    }
}
