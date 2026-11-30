import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export interface LinuxRuntimePlace {
    tarball: string;
    /* The `sha512-` digest npm states for the tarball. */
    integrity: string;
    /* The folder the package is unpacked into, with its `package/bin/ruimte`. */
    into: string;
}

export interface LinuxRuntimeDeps {
    fetch: typeof fetch;
    /* Unpacks a `.tgz` into a folder; throws the reason it could not. */
    untar(archive: string, into: string): Promise<void>;
    line(text: string): void;
}

function megabytes(bytes: number): string {
    return `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;
}

/*
 * Downloads the platform package once and holds it to the digest npm states, so a second start finds it in place and a
 * download that differs is never used. The package is unpacked beside the folder and moved in whole, so a stop halfway
 * leaves nothing that looks complete.
 */
export async function placeLinuxRuntime({ tarball, integrity, into }: LinuxRuntimePlace, deps: LinuxRuntimeDeps): Promise<void> {
    const marker = join(into, '.integrity');
    const binary = join(into, 'package', 'bin', 'ruimte');

    if ((await readFile(marker, 'utf8').catch(() => null)) === integrity && existsSync(binary)) {
        deps.line('Ruimte for Linux is here already');

        return;
    }

    deps.line(`Downloading ${tarball}`);

    const response = await deps.fetch(tarball);

    if (!response.ok) {
        throw new Error(`npm answered ${response.status} for ${tarball}`);
    }

    const bytes = new Uint8Array(await response.arrayBuffer());

    if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity) {
        throw new Error('The download does not match what npm states for it, so Ruimte did not use it.');
    }

    deps.line(`Downloaded ${megabytes(bytes.length)}, as npm states it`);

    const staging = `${into}.staging`;
    const archive = `${into}.tgz`;

    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    await writeFile(archive, bytes);

    try {
        await deps.untar(archive, staging);

        if (!existsSync(join(staging, 'package', 'bin', 'ruimte'))) {
            throw new Error(`${tarball} holds no Ruimte for Linux.`);
        }

        await rm(into, { recursive: true, force: true });
        await rename(staging, into);
        await writeFile(marker, integrity);
    } finally {
        await rm(archive, { force: true });
        await rm(staging, { recursive: true, force: true });
    }
}

/* `ruimte linux-runtime`, the step a start runs for a machine source that asked for Ruimte for Linux. */
export async function runLinuxRuntime(args: readonly string[], deps: LinuxRuntimeDeps): Promise<number> {
    const { values } = parseArgs({
        args: [...args],
        options: { tarball: { type: 'string' }, integrity: { type: 'string' }, into: { type: 'string' } },
        strict: true
    });

    if (values.tarball === undefined || values.integrity === undefined || values.into === undefined) {
        console.error('Usage: ruimte linux-runtime --tarball <url> --integrity <sha512-…> --into <folder>');

        return 1;
    }

    try {
        await placeLinuxRuntime({ tarball: values.tarball, integrity: values.integrity, into: values.into }, deps);

        return 0;
    } catch (e) {
        console.error(e instanceof Error ? e.message : String(e));

        return 1;
    }
}
