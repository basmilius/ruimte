import { stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { realOrNull } from '../disk/real-path.ts';
import { repositoryRoot } from './run.ts';

// Folders a person opens number in the tens; past this the oldest answer goes first.
const MAX_FOLDERS = 500;
// No path holds a NUL, so the parts of a discovery never run together.
const SEPARATOR = '\0';

interface Known {
    discovery: string;
    root: Promise<string | null>;
}

/*
 * What git's search for a checkout from `cwd` rests on: the folder as it really lies, and which of it and
 * every folder above it holds a `.git`, as a file or a folder. Null when the folder is gone. The same answer
 * here means `rev-parse --show-toplevel` answers the same, so a `git init`, a clone, a worktree added in a
 * folder or a checkout removed each give another one.
 */
export async function discoveryOf(cwd: string): Promise<string | null> {
    const real = await realOrNull(cwd);

    if (real === null) {
        return null;
    }

    const folders: string[] = [];

    for (let folder = real; ; folder = dirname(folder)) {
        folders.push(folder);

        if (dirname(folder) === folder) {
            break;
        }
    }

    const kinds = await Promise.all(
        folders.map((folder) =>
            stat(join(folder, '.git')).then(
                (found) => (found.isDirectory() ? 'd' : 'f'),
                () => null
            )
        )
    );
    const holding = folders.flatMap((folder, i) => (kinds[i] === null ? [] : [`${kinds[i]}${folder}`]));

    return [real, ...holding].join(SEPARATOR);
}

function holdsGit(discovery: string): boolean {
    return discovery.includes(SEPARATOR);
}

/*
 * The checkout root of a folder, asked of git once per folder for as long as what git searches stays
 * the same. Every client that comes back after a reconnect asks for the same folder, and each ask was a
 * git process; callers who come while git runs share that run.
 */
export class RepositoryRoots {
    private readonly known = new Map<string, Known>();
    private readonly lookup: (cwd: string) => Promise<string | null>;
    private readonly discover: (cwd: string) => Promise<string | null>;

    constructor(
        lookup: (cwd: string) => Promise<string | null> = (cwd) => repositoryRoot(cwd),
        discover: (cwd: string) => Promise<string | null> = discoveryOf
    ) {
        this.lookup = lookup;
        this.discover = discover;
    }

    async of(cwd: string): Promise<string | null> {
        const key = resolve(cwd);
        // Read before git runs, so a change while it runs makes the next ask differ and read again.
        const discovery = await this.discover(key);
        const known = this.known.get(key);

        if (discovery !== null && known?.discovery === discovery) {
            return await known.root;
        }

        const root = this.lookup(key);

        this.known.delete(key);

        if (discovery !== null) {
            this.remember(key, { discovery, root });
        }

        return await root;
    }

    private remember(key: string, entry: Known): void {
        if (this.known.size >= MAX_FOLDERS) {
            const oldest = this.known.keys().next().value;

            if (oldest !== undefined) {
                this.known.delete(oldest);
            }
        }

        const forget = (): void => {
            if (this.known.get(key) === entry) {
                this.known.delete(key);
            }
        };

        this.known.set(key, entry);
        // No checkout beside a `.git` may be a git that could not start, so that answer is asked again.
        entry.root.then((root) => {
            if (root === null && holdsGit(entry.discovery)) {
                forget();
            }
        }, forget);
    }
}
