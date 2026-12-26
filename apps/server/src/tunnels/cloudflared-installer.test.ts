import { describe, expect, spyOn, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { CloudflaredInstaller } from './cloudflared-installer.ts';
import { cloudflaredAsset } from './cloudflared-pins.ts';

const homeOf = tempHomes('ruimte-cloudflared-');

function installer(
    folder: string,
    extract: (archive: string, folder: string) => Promise<void>,
    download: () => Promise<Uint8Array> = async () => new Uint8Array()
): CloudflaredInstaller {
    return new CloudflaredInstaller(folder, {
        platform: 'darwin',
        arch: 'arm64',
        onPath: () => null,
        exists: async (path) => existsSync(path),
        download,
        extract,
        sha256: () => cloudflaredAsset('darwin', 'arm64')!.sha256
    });
}

test('a download that fails tells the person what to do and logs why', async () => {
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
        const refused = installer(
            await homeOf(),
            async () => undefined,
            () => Promise.reject(new Error('Answered 404'))
        );

        await expect(refused.install()).rejects.toThrow('Check the connection');
        expect(warned.mock.calls.flat().join('\n')).toContain('Answered 404');
    } finally {
        warned.mockRestore();
    }
});

describe('an install from an archive', () => {
    test('that breaks off while unpacking counts as no install, and the next one works', async () => {
        const home = await homeOf();
        const broken = installer(home, async (_archive, folder) => {
            await writeFile(join(folder, 'cloudflared'), 'half');

            throw new Error('No space left on device');
        });

        await expect(broken.install()).rejects.toThrow('No space left');
        expect(await broken.locate()).toBeNull();

        const working = installer(home, (_archive, folder) => writeFile(join(folder, 'cloudflared'), 'whole'));
        const path = await working.install();

        expect(await working.locate()).toBe(path);
        expect(await readFile(path, 'utf8')).toBe('whole');
    });
});
