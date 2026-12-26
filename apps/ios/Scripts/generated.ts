import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

/** The iOS app's folder, which every generated path is relative to. */
export const root = resolve(import.meta.dir, '..');

/**
 * The folder of the installed package `name` as `from` resolves it, which holds its manifest and license. A package without a
 * root export is found through another `entry` of it.
 */
export function packageDirectory(name: string, from: string, entry = name): string {
    let folder = dirname(createRequire(from).resolve(entry));
    while (true) {
        const manifest = resolve(folder, 'package.json');
        if (existsSync(manifest) && JSON.parse(readFileSync(manifest, 'utf8')).name === name) {
            return folder;
        }
        const parent = dirname(folder);
        if (parent === folder) {
            throw new Error(`Could not find the package ${name}`);
        }
        folder = parent;
    }
}

/** `value` as a quoted Swift literal. */
export function swiftString(value: string): string {
    if ([...value].some((char) => char.charCodeAt(0) < 0x20)) {
        throw new Error(`A control character cannot go into a Swift literal: ${JSON.stringify(value)}`);
    }
    return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/** Writes each file, or with `--check` fails on the first one that differs from what is on disk. */
export async function writeGenerated(outputs: ReadonlyMap<string, string | Uint8Array>, what: string): Promise<void> {
    const checking = process.argv.includes('--check');
    for (const [path, contents] of outputs) {
        const destination = resolve(root, path);
        if (checking) {
            const onDisk = await readFile(destination).catch(() => null);

            if (!onDisk?.equals(Buffer.from(contents))) {
                throw new Error(`Stale generated file: ${destination}`);
            }
        } else {
            await mkdir(resolve(destination, '..'), { recursive: true });
            await writeFile(destination, contents);
        }
    }
    console.log(`${checking ? 'Checked' : 'Generated'} ${what}.`);
}
