import { relative, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import type { GitStatus } from '@ruimte/contracts';
import { baseSearchRefs } from './status.ts';

/* Where one checkout keeps its own state, and where the repository keeps what its checkouts share; one folder for its main checkout. */
export interface GitLayout {
    gitDir: string;
    commonDir: string;
}

// What git writes that no status reads: reflogs, a fetch's result, the HEAD before a reset, a commit's message.
const UNREAD = new Set(['logs', 'FETCH_HEAD', 'ORIG_HEAD', 'COMMIT_EDITMSG']);
// What a linked checkout reads from the common folder. Everything else at its top belongs to the main checkout.
const SHARED = new Set(['config', 'packed-refs', 'refs', 'reftable', 'info', 'shallow', 'modules', 'remotes', 'branches']);

/* The full names a short ref name may stand for, by the rules git shortens a name with. */
function fullNames(short: string): string[] {
    return [short, `refs/${short}`, `refs/tags/${short}`, `refs/heads/${short}`, `refs/remotes/${short}`, `refs/remotes/${short}/HEAD`].filter((name) =>
        name.startsWith('refs/')
    );
}

/* The refs a status rests on: the branch HEAD names, its upstream, and the base with the refs that find it. */
export function statusRefs(status: GitStatus): Set<string> {
    const refs = new Set(baseSearchRefs(status.base));

    if (status.branch !== null) {
        refs.add(`refs/heads/${status.branch}`);
    }

    for (const short of [status.upstream, status.base]) {
        for (const name of short === null ? [] : fullNames(short)) {
            refs.add(name);
        }
    }

    return refs;
}

function followsRef(name: string, refs: ReadonlySet<string>): boolean {
    return refs.has(name) || [...refs].some((ref) => ref.startsWith(`${name}/`));
}

/*
 * Whether a change at `path`, in a repository's git folders, can move the status of one checkout. Every
 * worktree of the repository writes its HEAD, index, reflogs and branches into the common folder, so only
 * this checkout's own state, the refs its status names (`refs`, every ref while that is not known yet) and
 * what every checkout reads count. Loose objects and lock files move on every git command and never count.
 */
export function movesStatus(path: string, layout: GitLayout | null, refs: ReadonlySet<string> | null): boolean {
    if (path.includes(`${sep}objects${sep}`) || path.endsWith('.lock') || path.endsWith('~')) {
        return false;
    }

    if (layout === null) {
        return true;
    }

    const linked = layout.gitDir !== layout.commonDir;

    if (linked && isWithin(layout.gitDir, path)) {
        return !UNREAD.has(relative(layout.gitDir, path).split(sep)[0] ?? '');
    }

    if (!isWithin(layout.commonDir, path)) {
        return true;
    }

    const names = relative(layout.commonDir, path).split(sep);
    const first = names[0] ?? '';

    if (first === '') {
        return true;
    }

    if (first === 'objects' || UNREAD.has(first)) {
        return false;
    }

    // Another worktree's own state, unless the path is a folder above this checkout's.
    if (first === 'worktrees') {
        return isWithin(path, layout.gitDir);
    }

    if (first === 'refs') {
        return refs === null || followsRef(names.join('/'), refs);
    }

    return !linked || SHARED.has(first);
}
