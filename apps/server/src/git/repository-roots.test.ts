import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { discoveryOf, RepositoryRoots } from './repository-roots.ts';

const folder = resolve('/work/repo/src');
const root = resolve('/work/repo');

let discovery: string | null;
let answer: string | null;
let asked: string[];
let roots: RepositoryRoots;

beforeEach(() => {
    discovery = 'repo';
    answer = root;
    asked = [];
    roots = new RepositoryRoots(
        async (cwd) => {
            asked.push(cwd);
            return answer;
        },
        async () => discovery
    );
});

describe('RepositoryRoots', () => {
    test('twenty clients asking for one folder at once start one git', async () => {
        const answers = await Promise.all(Array.from({ length: 20 }, () => roots.of(folder)));

        expect(answers).toEqual(Array<string>(20).fill(root));
        expect(asked).toEqual([folder]);
    });

    test('asks git again once what it searches changed, and not before', async () => {
        await roots.of(folder);
        await roots.of(`${folder}/`);
        discovery = 'repo and a new .git';
        answer = folder;

        expect(await roots.of(folder)).toBe(folder);
        expect(asked).toEqual([folder, folder]);
    });

    test('a folder that is gone is asked of git every time', async () => {
        discovery = null;
        answer = null;
        await roots.of(folder);
        await roots.of(folder);

        expect(asked).toEqual([folder, folder]);
    });

    test('no checkout beside a .git is asked again, no checkout without one is kept', async () => {
        answer = null;
        discovery = `${folder}\0d${root}`;
        await roots.of(folder);
        await roots.of(folder);
        discovery = folder;
        await roots.of(folder);
        await roots.of(folder);

        expect(asked).toEqual([folder, folder, folder]);
    });
});

describe('discoveryOf', () => {
    let base: string;

    beforeEach(async () => {
        base = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-roots-')));
    });

    afterEach(async () => {
        await rm(base, { recursive: true, force: true });
    });

    test('changes when a folder becomes a checkout or a worktree is added in it, and is null once it is gone', async () => {
        const nested = join(base, 'repo', 'nested');
        await mkdir(nested, { recursive: true });
        const plain = await discoveryOf(nested);
        await mkdir(join(base, 'repo', '.git'));
        const initialized = await discoveryOf(nested);
        await writeFile(join(nested, '.git'), 'gitdir: elsewhere\n');
        const linked = await discoveryOf(nested);
        await rm(nested, { recursive: true });

        expect(new Set([plain, initialized, linked]).size).toBe(3);
        expect(await discoveryOf(nested)).toBeNull();
    });

    test('stays the same while nothing git searches changed', async () => {
        await mkdir(join(base, '.git'));
        const first = await discoveryOf(base);
        await writeFile(join(base, 'file.txt'), 'text\n');

        expect(await discoveryOf(base)).toBe(first);
    });
});
