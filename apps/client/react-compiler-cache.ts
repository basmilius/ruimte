import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Compiled } from './react-compiler-babel.ts';

/*
 * What the React Compiler made, one file per module under Vite's own cache folder, shared by `bun dev`,
 * `vite build` and the tests (and kept between CI runs by `ci.yml`). An entry holds only while the
 * module's text, the lockfile, the installed compiler and Babel and the compiler's set-up are what it was made from.
 * A linked worktree also reads the cache of the main checkout, so a new one compiles only what it changed.
 */

const CACHE_FOLDER = 'apps/client/node_modules/.vite/react-compiler';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// The installed packages as well as the lockfile, which a pull changes before an install follows it.
const INPUTS = [
    'bun.lock',
    'apps/client/react-compiler.ts',
    'apps/client/react-compiler-babel.ts',
    'apps/client/node_modules/babel-plugin-react-compiler/package.json',
    'apps/client/node_modules/@babel/core/package.json'
];

// A module of ADE CORE, in a linked checkout or in an install, up to the name of its package.
const ADECORE_FOLDER = /^.*[\\/](?:adecore[\\/]packages|node_modules[\\/]@adecore)[\\/]/;

interface Entry extends Compiled {
    key: string;
}

export class CompilerCache {
    private readonly root: string;
    private readonly version: string;
    private readonly folder: string;
    private readonly readable: readonly string[];

    constructor(root = ROOT) {
        const main = mainCheckout(root);

        this.root = root;
        this.version = hash(...INPUTS.map((path) => textOf(join(root, path))));
        this.folder = join(root, CACHE_FOLDER);
        this.readable = main === null ? [this.folder] : [this.folder, join(main, CACHE_FOLDER)];
    }

    async read(id: string, code: string): Promise<Compiled | null> {
        const key = hash(this.version, code);

        for (const folder of this.readable) {
            const entry = await readEntry(join(folder, this.nameOf(id)));

            if (entry?.key === key) {
                return { code: entry.code, map: entry.map };
            }
        }

        return null;
    }

    // Written aside and moved in, so a process that stops halfway never leaves half a module for the next one.
    async write(id: string, code: string, compiled: Compiled): Promise<void> {
        const file = join(this.folder, this.nameOf(id));
        const aside = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        try {
            await mkdir(this.folder, { recursive: true });
            await writeFile(aside, JSON.stringify({ key: hash(this.version, code), ...compiled } satisfies Entry));
            await rename(aside, file);
        } catch {
            // A module that is not kept is compiled again next time.
        }
    }

    // The same in every checkout, wherever that sits and whether it links ADE CORE or installs it.
    private nameOf(id: string): string {
        const [path = id] = id.split('?', 1);
        const query = id.slice(path.length);
        const name = ADECORE_FOLDER.test(path) ? path.replace(ADECORE_FOLDER, '@adecore/').replaceAll('\\', '/') : relative(this.root, path);

        return `${hash(name, query)}.json`;
    }
}

/* The checkout a linked worktree belongs to, read from the files git keeps for it; null for a main checkout. */
function mainCheckout(root: string): string | null {
    try {
        const gitFolder = resolve(
            root,
            readFileSync(join(root, '.git'), 'utf8')
                .replace(/^gitdir:/, '')
                .trim()
        );
        const common = resolve(gitFolder, readFileSync(join(gitFolder, 'commondir'), 'utf8').trim());

        return basename(common) === '.git' ? dirname(common) : null;
    } catch {
        return null;
    }
}

function textOf(file: string): string {
    return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

async function readEntry(file: string): Promise<Entry | null> {
    try {
        return JSON.parse(await readFile(file, 'utf8')) as Entry;
    } catch {
        return null;
    }
}

function hash(...parts: readonly string[]): string {
    const digest = createHash('sha256');
    for (const part of parts) {
        digest.update(part).update('\0');
    }
    return digest.digest('hex');
}
