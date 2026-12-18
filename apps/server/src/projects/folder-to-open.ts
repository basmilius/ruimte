import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { ProjectError } from './project-error.ts';

function resolveNamed(folder: string, home: string): string | null {
    if (folder === '~' || folder.startsWith('~/') || folder.startsWith('~\\')) {
        return resolve(join(home, folder.slice(1)));
    }

    return isAbsolute(folder) ? resolve(folder) : null;
}

/*
 * The folder a person named to open, as this machine knows it. `~` is this machine's home, whoever
 * typed it, and a relative path is refused: the daemon's own working folder means nothing to them.
 * Spaces around the text are pasted along more often than they are part of a name, so they go,
 * unless the folder with them exists.
 */
export function folderToOpen(folder: string, home: string = homedir(), exists: (path: string) => boolean = existsSync): string {
    const trimmed = folder.trim();

    if (trimmed !== folder) {
        const exact = resolveNamed(folder, home);

        if (exact !== null && exists(exact)) {
            return exact;
        }
    }

    const named = resolveNamed(trimmed, home);

    if (named === null) {
        throw new ProjectError('folder-not-found', `${trimmed} is not a full path; start it at the root or at ~`);
    }

    return named;
}
