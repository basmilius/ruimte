import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { placeLinuxRuntime, type LinuxRuntimeDeps } from './linux-runtime.ts';

const PACKAGE = new TextEncoder().encode('the package');
const INTEGRITY = `sha512-${createHash('sha512').update(PACKAGE).digest('base64')}`;
const TARBALL = 'https://registry.npmjs.org/@ruimte/linux-arm64/-/linux-arm64-0.40.0.tgz';

let root: string;
let into: string;
let downloads: number;
let unpacked: string[];
let served: Uint8Array<ArrayBuffer>;

beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'ruimte-linux-runtime-'));
    into = join(root, '0.40.0-linux-arm64');
    downloads = 0;
    unpacked = [];
    served = PACKAGE;
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true });
});

function deps(lines: string[] = []): LinuxRuntimeDeps {
    return {
        fetch: (async (input: string) => {
            downloads += 1;

            return input === TARBALL ? new Response(served) : new Response(null, { status: 404 });
        }) as typeof fetch,
        untar: async (_archive, folder) => {
            unpacked.push(folder);
            await mkdir(join(folder, 'package', 'bin'), { recursive: true });
            await writeFile(join(folder, 'package', 'bin', 'ruimte'), '');
        },
        line: (text) => void lines.push(text)
    };
}

describe('placing Ruimte for Linux', () => {
    test('downloads it once, as npm states it, into the folder a container gets', async () => {
        const lines: string[] = [];

        await placeLinuxRuntime({ tarball: TARBALL, integrity: INTEGRITY, into }, deps(lines));

        expect(existsSync(join(into, 'package', 'bin', 'ruimte'))).toBe(true);
        expect(unpacked).toHaveLength(1);

        await placeLinuxRuntime({ tarball: TARBALL, integrity: INTEGRITY, into }, deps(lines));

        expect(lines.at(-1)).toBe('Ruimte for Linux is here already');
        expect(downloads).toBe(1);
    });

    test('uses no download that differs from what npm states', async () => {
        served = new TextEncoder().encode('something else');

        await expect(placeLinuxRuntime({ tarball: TARBALL, integrity: INTEGRITY, into }, deps())).rejects.toThrow('does not match what npm states');
        expect(unpacked).toEqual([]);
        expect(existsSync(into)).toBe(false);
    });
});
