import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** Writes each file, or with `--check` fails on the first one that differs from what is on disk. Returns what it did, for the report line. */
export async function writeGenerated(outputs: ReadonlyMap<string, string>): Promise<'Checked' | 'Generated'> {
    const checking = process.argv.includes('--check');

    for (const [destination, contents] of outputs) {
        if (checking) {
            if ((await readFile(destination, 'utf8').catch(() => '')) !== contents) {
                throw new Error(`Stale generated file: ${destination}`);
            }
        } else {
            await mkdir(dirname(destination), { recursive: true });
            await writeFile(destination, contents);
        }
    }

    return checking ? 'Checked' : 'Generated';
}
