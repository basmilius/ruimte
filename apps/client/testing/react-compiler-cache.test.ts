import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CompilerCache } from '../react-compiler-cache';

const MODULE = 'apps/client/src/App.tsx';
const COMPILED = { code: 'compiled', map: null };

let folder: string;
let main: string;
let worktree: string;

beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'ruimte-compiler-cache-'));
    main = join(folder, 'main');
    worktree = join(folder, 'elsewhere', 'worktree');

    // What `git worktree add` leaves behind.
    const linked = join(main, '.git', 'worktrees', 'worktree');
    mkdirSync(linked, { recursive: true });
    mkdirSync(worktree, { recursive: true });
    writeFileSync(join(linked, 'commondir'), '../..\n');
    writeFileSync(join(worktree, '.git'), `gitdir: ${linked}\n`);
});

afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
});

test('a worktree reads what the main checkout compiled', async () => {
    await new CompilerCache(main).write(join(main, MODULE), 'source', COMPILED);

    expect(await new CompilerCache(worktree).read(join(worktree, MODULE), 'source')).toEqual(COMPILED);
});

test('a module the worktree changed is not read from the main checkout', async () => {
    await new CompilerCache(main).write(join(main, MODULE), 'source', COMPILED);

    expect(await new CompilerCache(worktree).read(join(worktree, MODULE), 'changed source')).toBeNull();
});

test('a worktree keeps what it compiled to itself', async () => {
    const cache = new CompilerCache(worktree);
    await cache.write(join(worktree, MODULE), 'changed source', COMPILED);

    expect(await cache.read(join(worktree, MODULE), 'changed source')).toEqual(COMPILED);
    expect(await new CompilerCache(main).read(join(main, MODULE), 'changed source')).toBeNull();
});
