import { beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { constants } from 'node:fs';
import * as filesystem from 'node:fs/promises';
import { chmod, link, mkdir, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FS_READ_MAX_TEXT_BYTES } from '@ruimte/contracts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { readFile as readForViewer } from './read.ts';
import { codeOf, projectBoundary } from './test-boundary.ts';
import { narrowTo, openForSave, realRoots, worktreeListsOnce, writeTextFile, type WriteBoundary } from './write.ts';

let root: string;
let project: string;
let outside: string;
let worktreesRoot: string;

function boundary(worktrees: string[] = []): WriteBoundary {
    return projectBoundary(root, project, worktrees);
}

async function put(path: string, content: string | Buffer): Promise<{ path: string; mtime: number }> {
    await writeFile(path, content);
    return { path, mtime: Math.round((await stat(path)).mtimeMs) };
}

const newHome = tempHomes('ruimte-fs-write-');

beforeEach(async () => {
    root = await newHome();
    project = join(root, 'project');
    outside = join(root, 'outside');
    worktreesRoot = join(root, 'home', 'worktrees');
    await Promise.all([mkdir(join(project, 'src'), { recursive: true }), mkdir(outside), mkdir(worktreesRoot, { recursive: true })]);
});

describe('fs.write', () => {
    test('writes over the mtime a read handed out and answers the new mtime and size', async () => {
        const { path } = await put(join(project, 'src', 'main.ts'), 'const a = 1;\n');
        const read = await readForViewer(path);
        if (read.kind !== 'text') {
            throw new Error('expected text');
        }

        const result = await writeTextFile(path, 'const café = 2;\n', read.mtime, boundary());

        expect(await readFile(path, 'utf8')).toBe('const café = 2;\n');
        const after = await stat(path);
        expect(result).toEqual({ size: 17, mtime: Math.round(after.mtimeMs) });
    });

    test('a read and a write of what it read leave the file as it was, byte for byte', async () => {
        const original = Buffer.concat([
            Buffer.from([0xef, 0xbb, 0xbf]),
            Buffer.from('<Project Sdk="Microsoft.NET.Sdk">\r\n  <!-- caf\u00e9 -->\r\n</Project>\r\n')
        ]);
        const { path } = await put(join(project, 'app.csproj'), original);
        const read = await readForViewer(path);
        if (read.kind !== 'text') {
            throw new Error('expected text');
        }

        await writeTextFile(path, read.text, read.mtime, boundary());

        expect(await readFile(path)).toEqual(original);
    });

    test('keeps the inode, the mode and every hard link', async () => {
        const { path, mtime } = await put(join(project, 'script.sh'), 'echo one and a longer tail\n');
        await chmod(path, 0o754);
        const twin = join(project, 'twin.sh');
        await link(path, twin);
        const before = await stat(path);

        await writeTextFile(path, 'echo two\n', mtime, boundary());

        const after = await stat(path);
        expect(after.ino).toBe(before.ino);
        if (process.platform !== 'win32') {
            expect(after.mode & 0o777).toBe(0o754);
        }
        expect(await readFile(twin, 'utf8')).toBe('echo two\n');
    });

    test('two saves against one mtime: one wins whole and the other is stale', async () => {
        const { path, mtime } = await put(join(project, 'race.txt'), 'start\n');
        const long = 'long '.repeat(2000);

        const results = await Promise.allSettled([writeTextFile(path, long, mtime, boundary()), writeTextFile(path, 'short', mtime, boundary())]);

        const fulfilled = results.filter((result) => result.status === 'fulfilled');
        const rejected = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
        expect(fulfilled).toHaveLength(1);
        expect(rejected.map((result) => (result.reason as { code?: string }).code)).toEqual(['stale']);
        const winner = results[0].status === 'fulfilled' ? long : 'short';
        expect(await readFile(path, 'utf8')).toBe(winner);
    });

    test('the same race through two hard links of one file', async () => {
        const { path, mtime } = await put(join(project, 'one.txt'), 'start\n');
        const twin = join(project, 'two.txt');
        await link(path, twin);
        const long = 'long '.repeat(2000);

        const results = await Promise.allSettled([writeTextFile(path, long, mtime, boundary()), writeTextFile(twin, 'short', mtime, boundary())]);

        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(await readFile(path, 'utf8')).toBe(results[0].status === 'fulfilled' ? long : 'short');
    });

    test('a save inside the millisecond of the read still moves the mtime, so the same read cannot save twice', async () => {
        const { path, mtime: written } = await put(join(project, 'tick.txt'), 'start\n');
        const future = new Date(written + 86_400_000);
        await utimes(path, future, future);
        const mtime = Math.round(future.getTime());

        const first = await writeTextFile(path, 'first\n', mtime, boundary());

        expect(first.mtime).toBeGreaterThan(mtime);
        expect(await codeOf(writeTextFile(path, 'second\n', mtime, boundary()))).toBe('stale');
        expect(await readFile(path, 'utf8')).toBe('first\n');
    });

    test('refuses a path outside every project folder and its worktrees', async () => {
        const { path, mtime } = await put(join(outside, 'secret.txt'), 'theirs\n');

        expect(await codeOf(writeTextFile(path, 'mine\n', mtime, boundary()))).toBe('outside-project');
        expect(await codeOf(writeTextFile(join(project, '..', 'outside', 'secret.txt'), 'mine\n', mtime, boundary()))).toBe('outside-project');
        expect(await readFile(path, 'utf8')).toBe('theirs\n');
    });

    test('refuses a file reached through a symlinked folder that leads out of the project', async () => {
        const { mtime } = await put(join(outside, 'secret.txt'), 'theirs\n');
        await symlink(outside, join(project, 'escape'));

        expect(await codeOf(writeTextFile(join(project, 'escape', 'secret.txt'), 'mine\n', mtime, boundary()))).toBe('outside-project');
        expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('theirs\n');
    });

    test('writes in a worktree under the worktrees folder, and only there', async () => {
        const worktree = join(worktreesRoot, 'project-1234', 'feature');
        await mkdir(worktree, { recursive: true });
        const inside = await put(join(worktree, 'a.ts'), 'one\n');
        const elsewhere = await put(join(outside, 'b.ts'), 'one\n');

        await writeTextFile(inside.path, 'two\n', inside.mtime, boundary([worktree, outside]));

        expect(await readFile(inside.path, 'utf8')).toBe('two\n');
        expect(await codeOf(writeTextFile(elsewhere.path, 'two\n', elsewhere.mtime, boundary([worktree, outside])))).toBe('outside-project');
    });

    test('writes in a worktree the daemon made outside the worktrees folder, and not in one it did not make', async () => {
        const made = join(root, 'wt', 'project-1234', 'feature');
        const foreign = join(root, 'wt', 'project-1234', 'foreign');
        await mkdir(made, { recursive: true });
        await mkdir(foreign, { recursive: true });
        const inside = await put(join(made, 'a.ts'), 'one\n');
        const other = await put(join(foreign, 'b.ts'), 'one\n');
        const registered: WriteBoundary = { ...boundary([made, foreign]), registeredWorktrees: async () => [made] };

        await writeTextFile(inside.path, 'two\n', inside.mtime, registered);

        expect(await readFile(inside.path, 'utf8')).toBe('two\n');
        expect(await codeOf(writeTextFile(other.path, 'two\n', other.mtime, registered))).toBe('outside-project');
    });

    test('lists a folder once for both lists and every check of a request, and still refuses what only git names', async () => {
        const made = join(root, 'wt', 'project-1234', 'feature');
        const planted = join(root, 'wt', 'project-1234', 'planted');
        await mkdir(made, { recursive: true });
        await mkdir(planted, { recursive: true });
        let listings = 0;
        const shared: WriteBoundary = {
            ...boundary(),
            ...worktreeListsOnce(async () => {
                listings += 1;

                return { listed: [made, planted], made: [made] };
            })
        };

        expect(await realRoots(shared)).toEqual([await filesystem.realpath(project), await filesystem.realpath(made)]);
        expect(await realRoots(shared)).toHaveLength(2);
        expect(listings).toBe(1);
    });

    test('a folder outside a repository has no worktrees to list', async () => {
        const lists = worktreeListsOnce(async () => {
            throw new Error('not a repository');
        });

        expect(await lists.worktreesOf(project)).toEqual([]);
        expect(await lists.registeredWorktrees!(project)).toEqual([]);
    });

    test('never writes over a file the sniff calls binary', async () => {
        const { path, mtime } = await put(join(project, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]));

        expect(await codeOf(writeTextFile(path, 'text\n', mtime, boundary()))).toBe('not-text');
        expect((await readFile(path))[0]).toBe(0x89);
    });

    test('refuses text over the cap in UTF-8 bytes, not in characters', async () => {
        const { path, mtime } = await put(join(project, 'big.txt'), 'small\n');
        // Two bytes each in UTF-8, so this is under the cap in characters and over it in bytes.
        const text = 'é'.repeat(FS_READ_MAX_TEXT_BYTES / 2 + 1);

        expect(await codeOf(writeTextFile(path, text, mtime, boundary()))).toBe('too-large');
        expect(await readFile(path, 'utf8')).toBe('small\n');
    });

    test('refuses a symlink, even one inside the project', async () => {
        const { path, mtime } = await put(join(project, 'real.txt'), 'real\n');
        const alias = join(project, 'alias.txt');
        await symlink(path, alias);

        expect(await codeOf(writeTextFile(alias, 'mine\n', mtime, boundary()))).toBe('not-a-file');
        expect(await readFile(path, 'utf8')).toBe('real\n');
    });

    test('refuses a symlink where the platform has no O_NOFOLLOW, and opens a plain file', async () => {
        const { path } = await put(join(project, 'real.txt'), 'real\n');
        const alias = join(project, 'alias.txt');
        await symlink(path, alias);

        const capability = Object.getOwnPropertyDescriptor(constants, 'O_NOFOLLOW');
        const reads = spyOn(filesystem, 'lstat');
        Object.defineProperty(constants, 'O_NOFOLLOW', { value: undefined, configurable: true });
        try {
            expect(await codeOf(openForSave(alias))).toBe('ELOOP');
            expect(reads).toHaveBeenCalledWith(alias);
            const handle = await openForSave(path);
            try {
                expect(reads).toHaveBeenCalledWith(path);
                await handle.writeFile('saved\n');
            } finally {
                await handle.close();
            }
            expect(await readFile(path, 'utf8')).toBe('saved\n');
        } finally {
            reads.mockRestore();
            if (capability) {
                Object.defineProperty(constants, 'O_NOFOLLOW', capability);
            } else {
                Reflect.deleteProperty(constants, 'O_NOFOLLOW');
            }
        }
    });

    test('a disk that fills up halfway leaves the file and its mtime as they were, so the next save goes through', async () => {
        const original = 'the first text\n'.repeat(40);
        const { path, mtime } = await put(join(project, 'full.txt'), original);
        const realOpen = filesystem.open;
        const opens = spyOn(filesystem, 'open').mockImplementation(async (...args: Parameters<typeof realOpen>) => {
            const handle = await realOpen(...args);
            const realWrite = handle.write.bind(handle) as (bytes: Uint8Array, offset: number, length: number, position: number) => Promise<unknown>;
            let writes = 0;

            // The disk takes the first half of the new text, refuses the rest and has room again for the old text.
            handle.write = (async (bytes: Uint8Array, offset: number, length: number, position: number) => {
                writes += 1;

                if (writes === 2) {
                    throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });
                }

                return await realWrite(bytes, offset, writes === 1 ? Math.floor(length / 2) : length, position);
            }) as typeof handle.write;

            return handle;
        });

        try {
            expect(await codeOf(writeTextFile(path, 'x'.repeat(5000), mtime, boundary()))).toBe('ENOSPC');
        } finally {
            opens.mockRestore();
        }

        expect(await readFile(path, 'utf8')).toBe(original);
        expect(Math.round((await stat(path)).mtimeMs)).toBe(mtime);
        await writeTextFile(path, 'second try\n', mtime, boundary());
        expect(await readFile(path, 'utf8')).toBe('second try\n');
    });

    test('answers the read codes for what is not there, not a file or not absolute', async () => {
        expect(await codeOf(writeTextFile(join(project, 'missing.txt'), 'x\n', 0, boundary()))).toBe('not-found');
        expect(await codeOf(writeTextFile(join(project, 'src'), 'x\n', 0, boundary()))).toBe('not-a-file');
        expect(await codeOf(writeTextFile('src/main.ts', 'x\n', 0, boundary()))).toBe('bad-path');
    });

    test('refuses the state Ruimte keeps in a project, however the path reaches it', async () => {
        await mkdir(join(project, '.ruimte', 'private'), { recursive: true });
        const shared = await put(join(project, '.ruimte', 'project.json'), '{}\n');
        const personal = await put(join(project, '.ruimte', 'private', 'project.json'), '{}\n');
        await symlink(join(project, '.ruimte'), join(project, 'state'));

        expect(await codeOf(writeTextFile(shared.path, '[]\n', shared.mtime, boundary()))).toBe('ruimte-state');
        expect(await codeOf(writeTextFile(personal.path, '[]\n', personal.mtime, boundary()))).toBe('ruimte-state');
        expect(await codeOf(writeTextFile(join(project, 'src', '..', '.ruimte', 'project.json'), '[]\n', shared.mtime, boundary()))).toBe('ruimte-state');
        expect(await codeOf(writeTextFile(join(project, 'state', 'private', 'project.json'), '[]\n', personal.mtime, boundary()))).toBe('ruimte-state');
        expect(await readFile(shared.path, 'utf8')).toBe('{}\n');
        expect(await readFile(personal.path, 'utf8')).toBe('{}\n');
    });

    test('refuses the state of a repository at any level, however the path reaches it', async () => {
        await mkdir(join(project, '.git'));
        await mkdir(join(project, 'vendor', 'lib', '.git'), { recursive: true });
        const own = await put(join(project, '.git', 'config'), '[core]\n');
        const inner = await put(join(project, 'vendor', 'lib', '.git', 'config'), '[core]\n');
        await symlink(join(project, '.git'), join(project, 'state'));

        expect(await codeOf(writeTextFile(own.path, 'fsmonitor = x\n', own.mtime, boundary()))).toBe('git-state');
        expect(await codeOf(writeTextFile(inner.path, 'fsmonitor = x\n', inner.mtime, boundary()))).toBe('git-state');
        expect(await codeOf(writeTextFile(join(project, 'state', 'config'), 'fsmonitor = x\n', own.mtime, boundary()))).toBe('git-state');
        expect(await readFile(own.path, 'utf8')).toBe('[core]\n');
        expect(await readFile(inner.path, 'utf8')).toBe('[core]\n');
    });

    test('writes a console a person keeps in the private state like any other file', async () => {
        await mkdir(join(project, '.ruimte', 'private', 'consoles'), { recursive: true });
        const console = await put(join(project, '.ruimte', 'private', 'consoles', 'shop 1.sql'), 'SELECT 1;\n');

        await writeTextFile(console.path, 'SELECT 2;\n', console.mtime, boundary());
        expect(await readFile(console.path, 'utf8')).toBe('SELECT 2;\n');
    });

    test('lets nobody write when the client holds no project', async () => {
        const { path, mtime } = await put(join(project, 'a.txt'), 'one\n');

        expect(await codeOf(writeTextFile(path, 'two\n', mtime, { ...boundary(), folders: [] }))).toBe('outside-project');
    });
});

describe('narrowTo', () => {
    test('lists no worktrees for a folder of an open project, however often it is asked', async () => {
        let listings = 0;
        const counted: WriteBoundary = {
            ...boundary(),
            worktreesOf: async () => {
                listings += 1;

                return [];
            }
        };

        for (let piece = 0; piece < 4; piece += 1) {
            expect((await narrowTo(counted, project)).folders).toEqual([await filesystem.realpath(project)]);
        }

        expect(await narrowTo(counted, join(project, 'src'))).toMatchObject({ folders: [await filesystem.realpath(join(project, 'src'))] });
        expect(listings).toBe(0);
    });

    test('lists the worktrees for a folder outside every open project, and refuses one git does not name', async () => {
        const worktree = join(worktreesRoot, 'feature');
        await mkdir(worktree);
        let listings = 0;
        const counted: WriteBoundary = {
            ...boundary(),
            worktreesOf: async () => {
                listings += 1;

                return [worktree];
            }
        };

        expect((await narrowTo(counted, worktree)).folders).toEqual([await filesystem.realpath(worktree)]);
        expect(await codeOf(narrowTo(counted, outside))).toBe('outside-project');
        expect(listings).toBe(2);
    });
});
