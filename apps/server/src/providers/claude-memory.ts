import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { claudeProjectSlug } from '@adecore/agents/chat';
import { defaultConfigFolder } from '../agents/install.ts';

// Claude Code cuts a longer folder name here and ends it with a hash of the whole path.
const MAX_SLUG = 200;

type Env = Record<string, string | undefined>;

/*
 * The folder Claude Code keeps its memory of a project in when it runs on the default account, which
 * is also where a `claude` a person starts outside Ruimte keeps it. The CLI names it only once a session
 * runs, so this follows how Claude Code 2.1.354 derives it. A version that derives it otherwise still gets
 * one folder for the whole project, only not the one it would have picked itself.
 */
export function defaultClaudeMemoryFolder(projectFolder: string, env: Env): string {
    const config = defaultConfigFolder('claude', env)!;

    return chosenFolder(config, env) ?? join(config, 'projects', folderNameOf(repositoryRoot(realFolder(projectFolder))), 'memory');
}

function realFolder(folder: string): string {
    try {
        return realpathSync(folder);
    } catch {
        return folder;
    }
}

/* The memory folder a person set for the default account themselves (`autoMemoryDirectory`). */
function chosenFolder(config: string, env: Env): string | null {
    let chosen: unknown;

    try {
        chosen = (JSON.parse(readFileSync(join(config, 'settings.json'), 'utf8')) as { autoMemoryDirectory?: unknown } | null)?.autoMemoryDirectory;
    } catch {
        return null;
    }

    if (typeof chosen !== 'string') {
        return null;
    }

    const folder = chosen.startsWith('~/') ? join(env.HOME ?? homedir(), chosen.slice(2)) : chosen;

    return isAbsolute(folder) ? folder : null;
}

function folderNameOf(path: string): string {
    const normal = path.normalize('NFC');
    const slug = claudeProjectSlug(normal);

    if (slug.length <= MAX_SLUG) {
        return slug;
    }

    let hash = 0;

    for (let i = 0; i < normal.length; i++) {
        hash = ((hash << 5) - hash + normal.charCodeAt(i)) | 0;
    }

    return `${slug.slice(0, MAX_SLUG)}-${Math.abs(hash).toString(36)}`;
}

/* The root of the repository a folder is in, and for a worktree that of the repository it belongs to; the folder itself outside one. */
function repositoryRoot(folder: string): string {
    for (let at = folder; ; at = dirname(at)) {
        const git = statSync(join(at, '.git'), { throwIfNoEntry: false });

        if (git?.isDirectory()) {
            return at;
        }
        if (git?.isFile()) {
            return worktreeOwner(at) ?? at;
        }
        if (dirname(at) === at) {
            return folder;
        }
    }
}

/* Null for a submodule, whose `.git` file names a folder without a `commondir`. */
function worktreeOwner(root: string): string | null {
    try {
        const named = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(root, '.git'), 'utf8'))![1]!.trim();
        const directory = resolve(root, named);
        const common = resolve(directory, readFileSync(join(directory, 'commondir'), 'utf8').trim());

        // A bare repository has no folder around it and stands for itself.
        return basename(common) === '.git' ? dirname(common) : common;
    } catch {
        return null;
    }
}
