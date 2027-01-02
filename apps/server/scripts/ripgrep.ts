import { chmod, copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readArchiveEntry } from '../src/archive/archive.ts';
import { sha256 } from '../src/disk/hash.ts';
import { ripgrepFileName } from '../src/fs/ripgrep.ts';

interface RipgrepArchive {
    readonly name: string;
    readonly sha256: string;
}

export const RIPGREP_VERSION = '16.0.0';

/*
 * The archive of every platform Ruimte ships, by Node's platform and architecture. For a bump, download
 * each archive, hash the bytes (`shasum -a 256`) and compare `ripgrep.LICENSE` with what is in it. The
 * Linux builds need glibc 2.18, which is older than what the daemon needs.
 */
export const RIPGREP_ARCHIVES: Readonly<Record<string, RipgrepArchive>> = {
    'darwin-arm64': {
        name: `ripgrep-${RIPGREP_VERSION}-aarch64-apple-darwin.tar.gz`,
        sha256: '5a145656d5067144001bfce6648767fd3254599aa736f1ffdb7fb907760b8ca1'
    },
    'linux-x64': {
        name: `ripgrep-${RIPGREP_VERSION}-x86_64-unknown-linux-gnu.tar.gz`,
        sha256: '165451eaf35f977c0bd6cff1fb93e4fcce0ebd87e90a4b5e976507baf50f4a03'
    },
    'linux-arm64': {
        name: `ripgrep-${RIPGREP_VERSION}-aarch64-unknown-linux-gnu.tar.gz`,
        sha256: '0b0bddcfaf42be1f3c56bf929d70defd1a2d96f2577aecbd7029a3734ddb4740'
    },
    'win32-x64': {
        name: `ripgrep-${RIPGREP_VERSION}-x86_64-pc-windows-msvc.zip`,
        sha256: 'f418ae83e63046a94a7b5f3a44bf3a169f66e689164856ecee02547131c73931'
    }
};

export type Download = (url: string) => Promise<Uint8Array>;

async function download(url: string): Promise<Uint8Array> {
    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(`${url} answered ${response.status}`);
    }

    return new Uint8Array(await response.arrayBuffer());
}

/*
 * Puts the pinned ripgrep of a target and its license in `nativeDir`, once the archive matched its
 * checksum. A target nobody ships has no pin and builds without, and that daemon searches with the
 * ripgrep on PATH or its own search.
 */
export async function placeRipgrep(nativeDir: string, platform: string, arch: string, fetchBytes: Download = download): Promise<void> {
    const archive = RIPGREP_ARCHIVES[`${platform}-${arch}`];

    if (archive === undefined) {
        console.warn(`There is no pinned ripgrep for ${platform}-${arch}, so this build has none.`);

        return;
    }

    const url = `https://github.com/BurntSushi/ripgrep/releases/download/${RIPGREP_VERSION}/${archive.name}`;
    const bytes = await fetchBytes(url);

    if (sha256(bytes) !== archive.sha256) {
        throw new Error(`${url} does not match the checksum this build pins`);
    }

    const file = ripgrepFileName(platform);
    const scratch = await mkdtemp(join(tmpdir(), 'ruimte-ripgrep-'));

    try {
        const downloaded = join(scratch, archive.name);
        await writeFile(downloaded, bytes);

        const binary = await readArchiveEntry(downloaded, `${archive.name.replace(/\.(tar\.gz|zip)$/, '')}/${file}`);
        await writeFile(join(nativeDir, file), binary.bytes);
        await chmod(join(nativeDir, file), 0o755);
        await copyFile(join(import.meta.dir, 'ripgrep.LICENSE'), join(nativeDir, 'ripgrep.LICENSE'));
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}
