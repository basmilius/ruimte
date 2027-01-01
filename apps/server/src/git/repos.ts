import { readdir, readFile } from 'node:fs/promises';
import { basename, join, posix, relative, sep, win32 } from 'node:path';
import { fileExists } from '@adecore/utils/fs';
import { isBelow } from '@adecore/utils/path';
import { PROJECT_DIR, type GitRepo, type GitReposResult } from '@ruimte/contracts';
import { realOrSelf } from '../disk/real-path.ts';
import { parseSharedFile, PROJECT_FILE } from '../projects/project-files.ts';
import { readIdeaName } from '../projects/project-identity.ts';
import { ignoredPaths } from './ignore.ts';
import { repositoryRoot, rootAsAsked } from './run.ts';
import { initializedSubmodules } from './worktree-submodules.ts';

// Past this the panel draws more sections than anybody reads, and every one of them costs a status run.
export const MAX_REPOS = 24;

/*
 * Folders the scan never enters: they hold dependencies, caches or build output, never a checkout a person works in.
 * Any other dot folder is looked at, since `.github` or `.docs` may be a checkout of its own.
 */
const SKIPPED = new Set([
    'node_modules',
    'vendor',
    'dist',
    'build',
    'target',
    'coverage',
    'Pods',
    '.git',
    PROJECT_DIR,
    '.cache',
    '.venv',
    '.next',
    '.nuxt',
    '.output',
    '.svelte-kit',
    '.angular',
    '.turbo',
    '.parcel-cache',
    '.vercel',
    '.expo',
    '.yarn',
    '.pnpm-store',
    '.gradle',
    '.dart_tool',
    '.build',
    '.swiftpm',
    '.terraform',
    '.tox',
    '.mypy_cache',
    '.pytest_cache',
    '.ruff_cache',
    '.idea',
    '.vscode'
]);

/* What the panel calls a repository: its path under the project folder with forward slashes, the way
   a launch stores its folder, or its own name when the folder sits inside it instead of the other way round. */
export function repoLabel(folder: string, path: string, platform: NodeJS.Platform = process.platform): string {
    const paths = platform === 'win32' ? win32 : posix;
    const within = paths.relative(folder, path);
    return within === '' || within === '..' || within.startsWith(`..${paths.sep}`) || paths.isAbsolute(within)
        ? paths.basename(path)
        : within.split(paths.sep).join('/');
}

/*
 * The folder in the project that names a repository, with `/` between names. `.` is the project folder, which names the
 * repository it is in, also one whose root is above it.
 */
export async function repositoryFolder(folder: string, path: string): Promise<string> {
    // Git names its root with every symlink resolved, so the project folder is held against it the same way.
    const within = relative(await realOrSelf(folder), await realOrSelf(path)).split(sep);

    return within[0] === '' || within[0] === '..' ? '.' : within.join('/');
}

/* The name a checkout declares: the name of the Ruimte project in it, else its `.idea/.name`. */
async function declaredName(path: string): Promise<string | undefined> {
    try {
        // Parsed in place: reading it through the store would set a corrupt file aside, in a folder that is not open.
        const read = parseSharedFile(await readFile(join(path, PROJECT_DIR, PROJECT_FILE), 'utf8'));
        if (read.kind === 'ok') {
            return read.document.file.name;
        }
    } catch {
        // No project file, or one that cannot be read: the editor's name is next.
    }
    return (await readIdeaName(path)) ?? undefined;
}

function inOrder(repos: readonly GitRepo[]): GitRepo[] {
    return [...repos].sort((left, right) => {
        if ((left.kind === 'root') !== (right.kind === 'root')) {
            return left.kind === 'root' ? -1 : 1;
        }
        return left.label < right.label ? -1 : left.label > right.label ? 1 : 0;
    });
}

/* Whether a folder is a checkout. A submodule and a linked worktree carry `.git` as a file rather
   than a directory, and both are one. */
function isCheckout(dir: string): Promise<boolean> {
    return fileExists(join(dir, '.git'));
}

/* The checkouts directly in a folder. A second level would cost a readdir per folder and only pays off for a `packages/*` layout. */
async function scan(folder: string): Promise<string[]> {
    let entries;
    try {
        entries = await readdir(folder, { withFileTypes: true });
    } catch {
        return [];
    }
    const candidates = entries.filter((entry) => entry.isDirectory() && !SKIPPED.has(entry.name)).map((entry) => join(folder, entry.name));
    // Outside a repository nothing is ignored, which is the answer `check-ignore` gives there anyway.
    const ignored = await ignoredPaths(candidates, folder);
    const found: string[] = [];
    for (const path of candidates) {
        if (!ignored.has(path) && (await isCheckout(path))) {
            found.push(path);
        }
    }
    return found;
}

/*
 * The initialized submodules of these checkouts, however deep they nest. Git is asked before the scan
 * runs, because a submodule is a checkout the scan would find too and only git can say it is one.
 */
async function addSubmodules(folder: string, checkouts: readonly string[], add: (path: string, kind: GitRepo['kind']) => void): Promise<void> {
    const lists = await Promise.all(checkouts.map(async (checkout) => (await initializedSubmodules(checkout)).map((path) => join(checkout, path))));

    for (const path of lists.flat()) {
        if (isBelow(folder, path)) {
            add(path, 'submodule');
        }
    }
}

/*
 * Every checkout the git panel can draw for a project folder: the repository the folder itself is in,
 * every initialized submodule under it, and every repository sitting beside it in the folder. A
 * folder that is no repository at all still has the ones below it, which is what a folder full of
 * apps is. Only the root may lie above the project folder; everything else has to sit inside it, so
 * a project that is one corner of a large repository does not inherit that repository's submodules.
 */
export async function listRepos(folder: string, outside: readonly string[] = []): Promise<GitReposResult> {
    const found = await repositoryRoot(folder);
    const root = found === null ? null : await rootAsAsked(folder, found);
    const repos: GitRepo[] = [];
    const known = new Set<string>();

    const add = (path: string, kind: GitRepo['kind']): void => {
        if (!known.has(path)) {
            known.add(path);
            repos.push({ path, label: repoLabel(folder, path), kind });
        }
    };

    if (root !== null) {
        add(root, 'root');
        await addSubmodules(folder, [root], add);
    }

    const nested = (await scan(folder)).filter((path) => !known.has(path));
    for (const path of nested) {
        add(path, 'nested');
    }
    await addSubmodules(folder, nested, add);

    const ordered = inOrder(repos);
    const named = await Promise.all(
        ordered.slice(0, MAX_REPOS).map(async (repo) => {
            const name = await declaredName(repo.path);
            return name === undefined ? repo : { ...repo, name };
        })
    );
    // Added by a person outside the project folder, after the rest and never cut by the cap.
    const added: GitRepo[] = [];
    for (const path of outside) {
        if (!known.has(path) && (await isCheckout(path))) {
            known.add(path);
            const name = await declaredName(path);
            added.push({ path, label: basename(path), kind: 'nested', outside: true, ...(name === undefined ? {} : { name }) });
        }
    }
    return { repos: [...named, ...added], truncated: ordered.length > MAX_REPOS };
}
