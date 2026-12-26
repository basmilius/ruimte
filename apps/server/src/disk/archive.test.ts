import { beforeEach, describe, expect, it } from 'bun:test';
import { exists, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { extractArchive, extractSingleFile, type ArchiveFormat } from './archive.ts';
import { buildTar, buildZip, tarGz, zip, type FixtureFile } from './test-archives.ts';

let folder = '';

const newHome = tempHomes('ruimte-archive-');

beforeEach(async () => {
    folder = await newHome();
});

const FILES: FixtureFile[] = [
    { path: 'bin/server', text: '#!/bin/sh\n', mode: 0o755 },
    { path: 'docs/readme.txt', text: 'hello' },
    { path: 'empty.txt', text: '' }
];

async function saved(bytes: Uint8Array): Promise<string> {
    const file = join(folder, 'release');
    await writeFile(file, bytes);

    return file;
}

describe('single-file releases', () => {
    const program = new TextEncoder().encode('#!/bin/sh\n');

    it('writes the one file where it is told, plain or gunzipped, and makes it runnable', async () => {
        for (const [format, bytes] of [
            ['raw', program],
            ['gz', gzipSync(program)]
        ] as const) {
            const target = join(folder, format, 'taplo');
            await extractSingleFile(await saved(bytes), format, target);

            expect(await readFile(target, 'utf8')).toBe('#!/bin/sh\n');

            if (process.platform !== 'win32') {
                expect((await stat(target)).mode & 0o777).toBe(0o755);
            }
        }
    });
});

describe('archives', () => {
    const packed: Record<ArchiveFormat, (files: readonly FixtureFile[]) => Uint8Array> = { 'tar.gz': tarGz, zip };

    for (const format of ['tar.gz', 'zip'] as const) {
        it(`writes a ${format} under a folder, executable where the archive says so`, async () => {
            const out = join(folder, 'out');

            expect(await extractArchive(await saved(packed[format](FILES)), format, out)).toEqual(['bin/server', 'docs/readme.txt', 'empty.txt']);
            expect(await readFile(join(out, 'bin/server'), 'utf8')).toBe('#!/bin/sh\n');
            expect(await readFile(join(out, 'docs/readme.txt'), 'utf8')).toBe('hello');
            expect(await readFile(join(out, 'empty.txt'), 'utf8')).toBe('');

            if (process.platform !== 'win32') {
                expect((await stat(join(out, 'bin/server'))).mode & 0o777).toBe(0o755);
                expect((await stat(join(out, 'docs/readme.txt'))).mode & 0o777).toBe(0o644);
            }
        });

        it(`never writes a path of a ${format} that is absolute or climbs out`, async () => {
            const outside = ['../escape.txt', 'a/../../escape.txt', '..\\escape.txt', 'C:\\escape.txt', join(folder, 'escape.txt')];
            const archive = packed[format](outside.map((path) => ({ path, text: 'out' })));

            expect(await extractArchive(await saved(archive), format, join(folder, 'out'))).toEqual([]);
            expect(await exists(join(folder, 'escape.txt'))).toBe(false);
        });

        it(`strips leading folders of a ${format} and keeps only what the filter wants`, async () => {
            const archive = packed[format](['repo-abc/a.php', 'repo-abc/b.md', 'repo-abc/LICENSE'].map((path) => ({ path, text: path })));
            const keep = (path: string): boolean => path.endsWith('.php') || path === 'LICENSE';

            expect(await extractArchive(await saved(archive), format, join(folder, 'out'), { strip: 1, keep })).toEqual(['a.php', 'LICENSE']);
        });
    }

    it('writes a name that only fits in the prefix of a tar header', async () => {
        const path = `${'deep/'.repeat(30)}file.php`;

        expect(await extractArchive(await saved(tarGz([{ path, text: '<?php' }])), 'tar.gz', join(folder, 'out'))).toEqual([path]);
    });

    it('leaves folders and links out', async () => {
        const tar = buildTar([
            { name: 'bin/', type: '5' },
            { name: 'bin/link', type: '2', linkName: '../target' },
            { name: 'bin/hard', type: '1', linkName: 'bin/server' },
            { name: 'bin/server', data: 'x' }
        ]);
        const zipped = buildZip([{ name: 'bin/' }, { name: 'bin/link', data: '../target', mode: 0o120777 }, { name: 'bin/server', data: 'x' }]);

        expect(await extractArchive(await saved(gzipSync(tar)), 'tar.gz', join(folder, 'tar'))).toEqual(['bin/server']);
        expect(await extractArchive(await saved(zipped), 'zip', join(folder, 'zip'))).toEqual(['bin/server']);
    });

    it('refuses something that is no zip and an archive that ends early', async () => {
        const whole = tarGz([{ path: 'a', text: 'x'.repeat(2000) }]);

        await expect(extractArchive(await saved(new TextEncoder().encode('not a zip')), 'zip', folder)).rejects.toThrow('not a zip');
        await expect(extractArchive(await saved(whole.subarray(0, 40)), 'tar.gz', folder)).rejects.toMatchObject({ code: 'corrupt' });
    });
});
