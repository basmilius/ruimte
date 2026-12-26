import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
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

function put(file: string, text: string): void {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
}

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

test('a worktree falls back to the main checkout when its own entry is out of date', async () => {
    await new CompilerCache(main).write(join(main, MODULE), 'source', COMPILED);
    const cache = new CompilerCache(worktree);
    await cache.write(join(worktree, MODULE), 'older source', { code: 'older', map: null });

    expect(await cache.read(join(worktree, MODULE), 'source')).toEqual(COMPILED);
});

test('a worktree git keeps by a relative path finds its main checkout', async () => {
    writeFileSync(join(worktree, '.git'), `gitdir: ${relative(worktree, join(main, '.git', 'worktrees', 'worktree'))}\n`);
    await new CompilerCache(main).write(join(main, MODULE), 'source', COMPILED);

    expect(await new CompilerCache(worktree).read(join(worktree, MODULE), 'source')).toEqual(COMPILED);
});

test.each(['bun.lock', 'apps/client/node_modules/babel-plugin-react-compiler/package.json'])('a checkout with another %s is not read from', async (input) => {
    put(join(main, input), 'one');
    put(join(worktree, input), 'another');
    await new CompilerCache(main).write(join(main, MODULE), 'source', COMPILED);

    expect(await new CompilerCache(worktree).read(join(worktree, MODULE), 'source')).toBeNull();
});

test('a module of ADE CORE is shared between a linked checkout and an install', async () => {
    const linked = join(folder, 'adecore', 'packages', 'ui', 'src', 'Button.tsx');
    const installed = join(worktree, 'node_modules', '.bun', '@adecore+ui@1.0.0+abc', 'node_modules', '@adecore', 'ui', 'src', 'Button.tsx');
    await new CompilerCache(main).write(linked, 'source', COMPILED);

    expect(await new CompilerCache(worktree).read(installed, 'source')).toEqual(COMPILED);
});

test('a query that holds a path does not name another module', async () => {
    const cache = new CompilerCache(main);
    await cache.write(join(main, 'src', 'App.ts'), 'source', COMPILED);

    expect(await cache.read(`${join(main, 'src', 'Foo.tsx')}?dir=/../App.ts`, 'source')).toBeNull();
});
