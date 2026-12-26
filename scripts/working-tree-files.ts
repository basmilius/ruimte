import { existsSync } from 'node:fs';
import { join } from 'node:path';

/* The files under `root` that match a glob, new ones included, each once and without those deleted but still in the index. */
export function workingTreeFiles(root: string, ...globs: string[]): string[] {
    const listed = Bun.spawnSync(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...globs], { cwd: root });

    if (listed.exitCode !== 0) {
        throw new Error(`git ls-files failed: ${listed.stderr.toString()}`);
    }

    return [...new Set(listed.stdout.toString().split('\0'))].filter((path) => path !== '' && existsSync(join(root, path)));
}
