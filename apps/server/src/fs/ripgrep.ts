import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { COMPILED } from '../version.ts';

/* The name of ripgrep in a build, which `scripts/ripgrep.ts` places in `native/` beside the daemon. */
export function ripgrepFileName(platform: string): string {
    return platform === 'win32' ? 'rg.exe' : 'rg';
}

/*
 * The ripgrep a search runs, or null when there is none. The one Ruimte ships wins from one on PATH: the
 * arguments and the JSON it answers with are tried against that version, and a daemon started as a
 * service has another PATH than the person's shell. A checkout has only the one on PATH. Looked up for
 * each search, so installing or losing one needs no restart.
 */
export function findRipgrep(
    compiled: boolean = COMPILED,
    executable: string = process.execPath,
    platform: string = process.platform,
    path: string = process.env.PATH ?? ''
): string | null {
    const shipped = join(dirname(executable), 'native', ripgrepFileName(platform));

    if (compiled && existsSync(shipped)) {
        return shipped;
    }

    // The PATH as it is now: Bun's own lookup keeps the one the process started with.
    return Bun.which('rg', { PATH: path });
}
