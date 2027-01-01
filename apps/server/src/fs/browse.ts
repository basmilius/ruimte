import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, resolve, sep } from 'node:path';
import { CodedError } from '@adecore/agents';
import { fileExists } from '@adecore/utils/fs';
import { PROJECT_DIR, type FsBrowseResult } from '@ruimte/contracts';
import { isDirectory } from '../disk/is-directory.ts';
import { PROJECT_FILE } from '../projects/project-files.ts';
import { classifyEntry } from './visibility.ts';

type BrowseErrorCode = 'cwd-required' | 'windows-path';

class BrowseError extends CodedError<BrowseErrorCode> {}

interface BrowseOptions {
    home?: string;
    platform?: NodeJS.Platform;
    /* Whether dot-folders come along even when the typed prefix does not start with a dot. */
    hidden?: boolean;
}

function visible(name: string, showHidden: boolean): boolean {
    const visibility = classifyEntry(name);
    return visibility !== 'never' && (showHidden || visibility === 'always');
}

function endsWithSeparator(path: string): boolean {
    return path.endsWith('/') || path.endsWith('\\');
}

function looksWindows(path: string): boolean {
    return /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

/* `~` becomes the home directory; a relative path counts from `cwd`; anything else is taken as is. */
export function resolveBrowsePath(partialPath: string, cwd: string | undefined, options: BrowseOptions = {}): string {
    const home = options.home ?? homedir();
    const platform = options.platform ?? process.platform;
    const trimmed = partialPath.trim();
    if (platform !== 'win32' && looksWindows(trimmed)) {
        throw new BrowseError('windows-path', 'That is a Windows path. This machine does not run Windows.');
    }
    if (trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
        return join(home, trimmed.slice(1));
    }
    if (trimmed.startsWith('./') || trimmed.startsWith('../') || trimmed === '.' || trimmed === '..') {
        if (!cwd) {
            throw new BrowseError('cwd-required', 'A relative path needs an open project to count from');
        }
        return resolve(cwd, trimmed);
    }
    return isAbsolute(trimmed) ? resolve(trimmed) : resolve(cwd ?? home, trimmed);
}

export function browseTarget(partialPath: string, cwd: string | undefined, options: BrowseOptions = {}): { parentPath: string; typedName: string } {
    const trimmed = partialPath.trim();
    const target = resolveBrowsePath(trimmed, cwd, options);
    const wholeDirectory = endsWithSeparator(trimmed) || trimmed === '~' || trimmed === '.' || trimmed === '..';

    return {
        parentPath: wholeDirectory ? target : dirname(target),
        typedName: wholeDirectory ? '' : basename(target)
    };
}

/*
 * Directories that complete what was typed. A path ending in a separator lists that directory;
 * otherwise the last segment filters its parent by prefix. Dot-folders and build output stay hidden
 * unless the prefix starts with a dot or the caller asks for them. Names alone decide, since this
 * answers a keystroke and has no time to ask git. A directory that cannot be read lists as empty,
 * and `exists` tells it apart from one that is not there. A folder typed in full is listed when it is
 * hidden or a link too, since a client offers to create a name that is not in the list.
 */
export async function browseDirectories(partialPath: string, cwd: string | undefined, options: BrowseOptions = {}): Promise<FsBrowseResult> {
    const { parentPath, typedName } = browseTarget(partialPath, cwd, options);
    let names: Array<{ name: string; isDirectory: boolean }>;
    try {
        names = (await readdir(parentPath, { withFileTypes: true })).map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }));
    } catch {
        return { parentPath: trimTrailing(parentPath), entries: [], exists: await isDirectory(parentPath) };
    }
    const prefix = typedName.toLowerCase();
    const showHidden = options.hidden === true || prefix.startsWith('.');
    const typedInFull = names.some((entry) => entry.name === typedName) && (await isDirectory(join(parentPath, typedName)));
    const matches = names
        .filter((entry) =>
            typedInFull && entry.name === typedName
                ? visible(entry.name, true)
                : entry.isDirectory && entry.name.toLowerCase().startsWith(prefix) && visible(entry.name, showHidden)
        )
        .sort((a, b) => a.name.localeCompare(b.name));
    const entries = await Promise.all(
        matches.map(async (entry) => {
            const fullPath = join(parentPath, entry.name);
            return { name: entry.name, fullPath, hasCanvas: await fileExists(join(fullPath, PROJECT_DIR, PROJECT_FILE)) };
        })
    );
    return { parentPath: trimTrailing(parentPath), entries, exists: true };
}

/* A separator on the end says "list this", which the answer no longer means; a root keeps its, since `C:` alone is no full path. */
function trimTrailing(path: string): string {
    return path.endsWith(sep) && path !== parse(path).root ? path.slice(0, -1) : path;
}
