import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BUILD_FILE } from '@ruimte/service/runtime';
import { downloadScrcpyServer } from '../src/devices/scrcpy-server.ts';
import { placeDatabaseHelper } from './database-helper.ts';
import { placeRipgrep } from './ripgrep.ts';

/*
 * Compiles the daemon into one executable per platform, under `dist/<os>-<arch>/`. The folder names
 * follow electron-builder's macros, so the desktop build picks the right one with `${os}-${arch}`.
 *
 *   bun scripts/compile.ts                                     the machine it runs on
 *   bun scripts/compile.ts --os mac --arch x64                 cross-compile
 *   bun scripts/compile.ts --target darwin-arm64 --outdir out  the names the npm packages use, into a folder of choice
 *   bun scripts/compile.ts --target linux-arm64 --unless-current   nothing when no file the last compile read changed
 */
const { values: flags } = parseArgs({
    args: process.argv.slice(2),
    options: {
        os: { type: 'string', default: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux' },
        arch: { type: 'string', default: process.arch },
        target: { type: 'string' },
        outdir: { type: 'string' },
        'unless-current': { type: 'boolean', default: false }
    },
    strict: true
});

// `--target` speaks Node's names (`darwin-arm64`), which is what the npm packages are called after.
const nodeOs: Record<string, string> = { darwin: 'mac', linux: 'linux', win32: 'win', windows: 'win' };
const [targetOs = '', targetArch = ''] = flags.target?.split('-') ?? [];
const values = flags.target ? { os: nodeOs[targetOs] ?? targetOs, arch: targetArch } : { os: flags.os, arch: flags.arch };

const bunOs: Record<string, string> = { mac: 'darwin', linux: 'linux', win: 'windows' };
const nodePlatform: Record<string, string> = { mac: 'darwin', linux: 'linux', win: 'win32' };
if (!(values.os in bunOs) || !['x64', 'arm64'].includes(values.arch)) {
    console.error(`Unsupported target ${values.os}-${values.arch}`);
    process.exit(1);
}

const root = join(import.meta.dir, '..');
const outDir = flags.outdir ? resolve(flags.outdir) : join(root, 'dist', `${values.os}-${values.arch}`);
const binary = join(outDir, values.os === 'win' ? 'ruimte.exe' : 'ruimte');
// What the last compile into this folder read, so a machine source that compiles on every start waits only after a change.
const stampFile = `${outDir}.inputs.json`;
const metafile = `${outDir}.metafile.json`;
const stampSalt = [`${values.os}-${values.arch}`, process.env.RUIMTE_VERSION ?? '', process.env.RUIMTE_TELEMETRY ?? ''];
if (flags['unless-current'] && existsSync(binary) && (await currentStamp()) !== null) {
    console.log(`${binary} is current: nothing it was compiled from changed`);
    process.exit(0);
}
await rm(stampFile, { force: true });
await mkdir(outDir, { recursive: true });

const entries = [
    join(root, 'src', 'main.ts'),
    // A worker is a module of its own in the binary; `src/fs/grep.ts` finds it at `./fs/grep-worker.ts`, and `src/fs/find-in-file.ts` its own beside it.
    join(root, 'src', 'fs', 'find-worker.ts'),
    join(root, 'src', 'fs', 'grep-worker.ts'),
    join(root, 'src', 'telemetry', 'watchdog-worker.ts')
];
const args = [
    'build',
    '--conditions=source',
    '--compile',
    `--target=bun-${bunOs[values.os]}-${values.arch}`,
    // Keep top-level await and dynamic imports while moving JavaScript compilation out of every daemon start.
    '--bytecode',
    '--format=esm',
    // Names stay, so a stack trace reads without a source map.
    '--minify-whitespace',
    '--minify-syntax',
    ...entries
];
// Windows names a program by these wherever it asks a person about it, in the firewall's question among them; Bun writes them only on Windows.
if (values.os === 'win' && process.platform === 'win32') {
    const version = (process.env.RUIMTE_VERSION ?? '0.0.0').split(/[-+]/)[0];
    args.push(
        '--windows-title=Ruimte',
        '--windows-publisher=Bas Milius',
        '--windows-copyright=Copyright © 2026 Bas Milius',
        '--windows-description=Ruimte',
        `--windows-version=${version}.0`,
        `--windows-icon=${resolve(root, '../desktop/build/icon/AppIcon.ico')}`
    );
}
// A release believes the pinned statement keys and nothing else, whatever its environment holds.
args.push('--define', 'process.env.RUIMTE_PULSAR_TEST_STATEMENT_KEY=""');
if (process.env.RUIMTE_VERSION) {
    args.push('--define', `process.env.RUIMTE_VERSION=${JSON.stringify(process.env.RUIMTE_VERSION)}`);
}
// Only a release reports crashes (`src/telemetry/reporter.ts`); any other compile is stamped silent, whatever runs it later.
args.push('--define', `process.env.RUIMTE_TELEMETRY=${JSON.stringify(process.env.RUIMTE_TELEMETRY === '1' ? '1' : '')}`);
// The same id goes into the binary and into `ruimte.build` beside it, which is how the desktop app
// tells the daemon in its bundle from an older one still running as the background service.
const buildId = `${process.env.RUIMTE_VERSION ?? 'dev'}-${crypto.randomUUID()}`;
args.push('--define', `process.env.RUIMTE_BUILD=${JSON.stringify(buildId)}`);
// The binary ships without its source map; `scripts/upload-source-map.ts` hands it to Observatory under this id.
const debugId = crypto.randomUUID();
args.push('--define', `process.env.RUIMTE_DEBUG_ID=${JSON.stringify(debugId)}`);
const symbolsDir = `${outDir}.symbols`;
if (values.os === 'mac' && process.platform !== 'darwin') {
    // Only `codesign` can repair the daemon's signature, so a macOS binary built elsewhere is one the kernel refuses to start.
    console.error('A macOS binary has to be compiled on macOS.');
    process.exit(1);
}

const nativeDir = join(outDir, 'native');
// A removed helper must not survive an incremental build.
await rm(nativeDir, { recursive: true, force: true });
await mkdir(nativeDir, { recursive: true });

/* Copies a helper the daemon starts into `native` under its own name. */
async function placeExecutable(source: string): Promise<void> {
    const placed = join(nativeDir, basename(source));
    await copyFile(source, placed);
    await chmod(placed, 0o755);
}

const rustTarget = `${values.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`;

// The daemon and every native helper write to places of their own, so they build side by side.
const builds: Array<Promise<number>> = [
    run(['bun', ...args, '--sourcemap=none', `--metafile=${metafile}`, '--outfile', binary], root).then(async (exitCode) => {
        if (exitCode !== 0 || values.os !== 'mac') {
            return exitCode;
        }
        // Bun 1.4 writes the bundle after signing, which leaves a signature the kernel refuses (SIGKILL on launch); an ad-hoc re-sign fixes it and a release signs again with the real identity anyway.
        return run(['codesign', '--sign', '-', '--force', binary], root, 'ignore');
    }),
    sourceMap()
];

if (values.os === 'mac') {
    builds.push(
        run(['bun', resolve(root, '../ios-device-bridge/scripts/build.ts'), '--target', rustTarget, '--outfile', join(nativeDir, 'ios-device-bridge')], root)
    );

    const middleware = Bun.resolveSync('serve-sim/middleware', root);
    await copyFile(join(dirname(middleware), 'native', 'serve-sim-native.node'), join(nativeDir, 'serve-sim-native.node'));
    await placeExecutable(join(dirname(middleware), 'simax', 'serve-sim-ax-settings'));
    // Runs inside an iPhone Duo simulator for its hinge and buttons; the 3D preview beside it in the package is not used.
    await placeExecutable(join(dirname(middleware), 'simduo', 'serve-sim-duo-hid'));
    // The camera feed of a simulator: the helper writes the frames, and an app launched with the library reads them.
    await placeExecutable(join(dirname(middleware), 'simcam', 'serve-sim-camera-helper'));
    await copyFile(join(dirname(middleware), 'simcam', 'libSimCameraInjector.dylib'), join(nativeDir, 'libSimCameraInjector.dylib'));

    // The pages an agent opens in WebKit; any other system has no WebKit to run them in.
    builds.push(run(['bun', resolve(root, '../webkit-pages/scripts/build.ts'), '--arch', values.arch, '--outfile', join(nativeDir, 'webkit-pages')], root));

    // Apple Speech exists only on macOS, so a Linux or Windows build has no helper and reports Speech to Text as unavailable.
    const speechRoot = join(root, '../speech-bridge');
    const speechSwift = ['swift', 'build', '-c', 'release', '--arch', values.arch === 'arm64' ? 'arm64' : 'x86_64', '--product', 'speech-bridge'];
    const speechBuilt = join(
        Bun.spawnSync([...speechSwift, '--show-bin-path'], { cwd: speechRoot })
            .stdout.toString()
            .trim(),
        'speech-bridge'
    );
    // CI restores a binary built from these exact sources (`cache-native-builds`), and swift would only link it again.
    const speechBuild = process.env.RUIMTE_SWIFT_CACHE_HIT === 'true' && existsSync(speechBuilt) ? Promise.resolve(0) : run(speechSwift, speechRoot);
    builds.push(
        speechBuild.then(async (exitCode) => {
            if (exitCode !== 0) {
                return exitCode;
            }
            await placeExecutable(speechBuilt);
            return 0;
        })
    );

    // The desktop build moves `Helpers` out of the daemon's folder into the app's own; see electron-builder.yml.
    builds.push(
        run(
            ['bun', resolve(root, '../computer-use/scripts/build.ts'), '--variant', 'release', '--arch', values.arch, '--outdir', join(outDir, 'Helpers')],
            root
        )
    );
}

// Every build settles before the script ends, so a failure never leaves another one running on its own.
const settled = await Promise.allSettled(builds);
for (const result of settled) {
    if (result.status === 'rejected') {
        console.error(result.reason instanceof Error ? result.reason.message : String(result.reason));
        process.exit(1);
    }
    if (result.value !== 0) {
        process.exit(result.value);
    }
}

try {
    await placeDatabaseHelper(root, nativeDir, nodePlatform[values.os]!, values.arch);
} catch (e) {
    console.error(`The database helper could not be placed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
}

try {
    await placeRipgrep(nativeDir, nodePlatform[values.os]!, values.arch);
} catch (e) {
    console.error(`ripgrep could not be placed: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
}

if (values.os === 'mac' || values.os === 'linux') {
    // Android devices work the same on both, through the screen server pushed onto them.
    await downloadScrcpyServer(nativeDir);
}

await writeFile(join(outDir, BUILD_FILE), `${buildId}\n`);
await writeStamp();
console.log(`Compiled ${binary}`);

/* A digest of every input the bundle read, by its size and time, with this script and what it stamps in. */
async function digestOf(inputs: readonly string[]): Promise<string | null> {
    const hash = new Bun.CryptoHasher('sha256').update(JSON.stringify(stampSalt));

    for (const input of [import.meta.path, ...inputs]) {
        const path = resolve(root, input);

        if (!existsSync(path)) {
            return null;
        }

        const { size, mtimeMs } = await stat(path);

        hash.update(`${path}\n${size}\n${mtimeMs}\n`);
    }

    return hash.digest('hex');
}

/* The stamp of the last compile when every file it read is as it was, else null. */
async function currentStamp(): Promise<string | null> {
    const kept = JSON.parse((await readFile(stampFile, 'utf8').catch(() => 'null')) as string) as { digest?: string; inputs?: string[] } | null;

    if (kept?.digest === undefined || kept.inputs === undefined) {
        return null;
    }

    return (await digestOf(kept.inputs)) === kept.digest ? kept.digest : null;
}

async function writeStamp(): Promise<void> {
    const meta = JSON.parse((await readFile(metafile, 'utf8').catch(() => 'null')) as string) as { inputs?: Record<string, unknown> } | null;

    await rm(metafile, { force: true });

    // Bun names a few inputs that are no file, such as its own runtime modules.
    const inputs = Object.keys(meta?.inputs ?? {}).filter((input) => existsSync(resolve(root, input)));
    const digest = inputs.length === 0 ? null : await digestOf(inputs);

    if (digest !== null) {
        await writeFile(stampFile, JSON.stringify({ digest, inputs }));
    }
}

/*
 * The source map of the binary, from a second build with the same arguments, which lays the bundle out
 * the same way. Bun puts any source map into the binary as well, so that binary is thrown away and
 * only its map is kept, beside the binary's folder rather than in it, under the stamped debug id.
 */
async function sourceMap(): Promise<number> {
    const scratch = `${outDir}.map-build`;
    await rm(scratch, { recursive: true, force: true });
    await mkdir(scratch, { recursive: true });
    try {
        const exitCode = await run(['bun', ...args, '--sourcemap=external', '--outfile', join(scratch, basename(binary))], root);
        if (exitCode !== 0) {
            return exitCode;
        }
        // The workers get maps of their own, named after them; the one named after the binary is the daemon's.
        const name = (await readdir(scratch)).find((file) => file.startsWith('ruimte') && file.endsWith('.map'));
        if (name === undefined) {
            console.error('The source map build wrote no map of the daemon.');
            return 1;
        }
        const map = JSON.parse(await readFile(join(scratch, name), 'utf8')) as Record<string, unknown>;
        await rm(symbolsDir, { recursive: true, force: true });
        await mkdir(symbolsDir, { recursive: true });
        await writeFile(join(symbolsDir, 'ruimte.map'), JSON.stringify({ ...map, debugId, debug_id: debugId }));
        return 0;
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

async function run(command: string[], cwd: string, stdout: 'inherit' | 'ignore' = 'inherit'): Promise<number> {
    const child = Bun.spawn(command, { cwd, stdio: ['ignore', stdout, 'inherit'] });
    return await child.exited;
}
