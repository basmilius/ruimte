import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FsReadBytesPayload } from '@ruimte/contracts';
import { readBytesWithin } from './read-bytes-within.ts';
import type { WriteBoundary } from './write.ts';

let root: string;
let folder: string;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-read-bytes-')));
    folder = join(root, 'project');
    await mkdir(join(folder, 'src'), { recursive: true });
    await mkdir(join(root, 'outside'));
    await writeFile(join(folder, 'src', 'app.ts'), 'inside');
    await writeFile(join(root, 'outside', 'app.ts'), 'secret');
});

afterEach(() => rm(root, { recursive: true, force: true }));

/* The project folder as the boundary, with something that happens while the machine works out what lies in it. */
function boundary(meanwhile: () => Promise<void> = async () => undefined): WriteBoundary {
    return {
        folders: [folder],
        worktreesOf: async () => {
            await meanwhile();

            return [];
        },
        worktreesRoot: join(root, 'worktrees')
    };
}

function read(within: WriteBoundary) {
    return readBytesWithin({ path: join(folder, 'src', 'app.ts'), offset: 0, length: 100 } as FsReadBytesPayload, within);
}

// Windows renames no folder that holds an open file, so the swap this plays cannot happen there.
test.skipIf(process.platform === 'win32')('never reads a file outside the folder, also when a folder above it becomes a link while it is judged', async () => {
    const swapped = boundary(async () => {
        await rename(join(folder, 'src'), join(root, 'kept'));
        await symlink(join(root, 'outside'), join(folder, 'src'), 'dir');
    });

    expect(new TextDecoder().decode((await read(swapped)).bytes)).toBe('inside');
    // The link stands now, so the next piece is refused.
    await expect(read(boundary())).rejects.toMatchObject({ code: 'outside-project' });
});

test('answers conflict for a file written while it was read, rather than its new bytes under the old version', async () => {
    const written = boundary(() => writeFile(join(folder, 'src', 'app.ts'), 'INSIDE and more'));

    await expect(read(written)).rejects.toMatchObject({ code: 'conflict' });
    expect(new TextDecoder().decode((await read(boundary())).bytes)).toBe('INSIDE and more');
});
