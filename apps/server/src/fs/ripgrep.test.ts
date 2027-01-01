import { afterEach, beforeEach, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findRipgrep, ripgrepFileName } from './ripgrep.ts';

let root: string;
let daemon: string;
let shipped: string;
let own: string;
let path: string;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-ripgrep-test-'));
    daemon = join(root, 'app', 'ruimte');
    shipped = join(root, 'app', 'native', ripgrepFileName(process.platform));
    path = join(root, 'bin');
    own = join(path, ripgrepFileName(process.platform));

    for (const file of [shipped, own]) {
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(file, '');
        await chmod(file, 0o755);
    }
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

test('a build runs the ripgrep it ships, before one on PATH', () => {
    expect(findRipgrep(true, daemon, process.platform, path)).toBe(shipped);
});

test('a build that lost it, and a checkout, run the one on PATH, or none', async () => {
    expect(findRipgrep(false, daemon, process.platform, path)).toBe(own);

    await rm(shipped);

    expect(findRipgrep(true, daemon, process.platform, path)).toBe(own);
    expect(findRipgrep(true, daemon, process.platform, '')).toBeNull();
});
