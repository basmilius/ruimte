import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

/*
 *   bun scripts/build.ts                                    for this Mac, where a daemon of this checkout looks for it
 *   bun scripts/build.ts --arch arm64 --outfile <path>      for a release
 */
const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { arch: { type: 'string', default: process.arch }, outfile: { type: 'string' } },
    strict: true
});

if (process.platform !== 'darwin') {
    console.log('Skipped the WebKit helper: it is macOS only.');
    process.exit(0);
}

const root = resolve(import.meta.dir, '..');
const product = 'webkit-pages';
const swift = ['swift', 'build', '-c', 'release', '--arch', values.arch === 'arm64' ? 'arm64' : 'x86_64', '--product', product];
const built = join(
    Bun.spawnSync([...swift, '--show-bin-path'], { cwd: root })
        .stdout.toString()
        .trim(),
    product
);

// CI restores a binary built from these exact sources (`cache-native-builds`), and swift would only link it again.
if (process.env.RUIMTE_SWIFT_CACHE_HIT !== 'true' || !existsSync(built)) {
    const { exitCode } = Bun.spawnSync(swift, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
    if (exitCode !== 0) {
        process.exit(exitCode || 1);
    }
}

if (values.outfile !== undefined) {
    const output = resolve(values.outfile);
    await mkdir(dirname(output), { recursive: true });
    await copyFile(built, output);
    await chmod(output, 0o755);
}
