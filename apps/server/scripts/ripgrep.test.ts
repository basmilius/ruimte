import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placeRipgrep } from './ripgrep.ts';

let native: string;

beforeEach(async () => {
    native = await mkdtemp(join(tmpdir(), 'ruimte-ripgrep-place-'));
});

afterEach(async () => {
    await rm(native, { recursive: true, force: true });
});

test('an archive that is not the pinned one fails the build and places nothing', async () => {
    const asked: string[] = [];
    const placing = placeRipgrep(native, 'linux', 'x64', async (url) => {
        asked.push(url);

        return new TextEncoder().encode('something else');
    });

    await expect(placing).rejects.toThrow('does not match the checksum');
    expect(asked).toEqual([expect.stringMatching(/^https:\/\/github\.com\/BurntSushi\/ripgrep\/releases\/download\/.+-x86_64-unknown-linux-gnu\.tar\.gz$/)]);
    expect(await readdir(native)).toEqual([]);
});
