import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// The module calls AppKit, so only macOS builds and ships it.
if (process.platform !== 'darwin') {
    process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outfile = join(root, 'dist', 'native', 'trackpad.node');
mkdirSync(dirname(outfile), { recursive: true });

// Both architectures in one file, so a build for the other one needs no second step. Electron's main process provides
// the Node-API symbols, so they stay undefined until the module loads.
const build = spawnSync(
    'clang',
    [
        ...['-dynamiclib', '-undefined', 'dynamic_lookup', '-fobjc-arc', '-O2', '-Wall', '-Werror'],
        ...['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=26.0', '-framework', 'AppKit', '-framework', 'Quartz'],
        ...[join(root, 'native', 'trackpad.m'), '-o', outfile]
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] }
);

if (build.error) {
    console.error(build.error.message);
}

process.exit(build.status ?? 1);
