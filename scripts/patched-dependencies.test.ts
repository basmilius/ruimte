import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Bun skips a patch for a version nothing resolves to without a word, so a bump of the package drops it unnoticed.
test('every patch is for a version the lockfile resolves', () => {
    const { patchedDependencies } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { patchedDependencies: Record<string, string> };
    const lockfile = readFileSync(join(ROOT, 'bun.lock'), 'utf8');
    const dormant = Object.keys(patchedDependencies).filter((dependency) => !lockfile.includes(`["${dependency}"`));

    expect(dormant).toEqual([]);
});
