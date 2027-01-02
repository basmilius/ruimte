import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BUILD_FILE, bunRuntimeFile, EXTENSION_CLI_FILE } from '@ruimte/service/runtime';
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
 *   bun scripts/compile.ts --no-aot                            on Bun's JIT, as a build for another platform always is
 *
 * The daemon is compiled ahead of time, which Bun only does for the platform it runs on. That binary holds
 * no `bun`, so `ruimte-bun` goes beside it for what runs on Bun (`bunRuntime`, `src/language/runtime.ts`).
 */
const { values: flags } = parseArgs({
    args: process.argv.slice(2),
    options: {
        os: { type: 'string', default: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux' },
        arch: { type: 'string', default: process.arch },
        target: { type: 'string' },
        outdir: { type: 'string' },
        'no-aot': { type: 'boolean', default: false }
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
await mkdir(outDir, { recursive: true });

const aot = !flags['no-aot'] && nodePlatform[values.os] === process.platform && values.arch === process.arch;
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
    '--format=esm',
    // Without a JIT the bytecode saves the compilation of every start. Names stay, so a stack trace reads without a source map.
    ...(aot ? ['--aot'] : ['--bytecode', '--minify-whitespace', '--minify-syntax']),
    ...entries
];
// What a program that runs on Bun gets, and the command line of `ruimte extension`, which bundles with it.
const bunRuntime = join(outDir, bunRuntimeFile(nodePlatform[values.os] as NodeJS.Platform));
const bunRuntimeArgs = ['build', '--compile', `--target=bun-${bunOs[values.os]}-${values.arch}`, join(root, 'src', 'bun-runtime-stub.ts')];
const extensionCliArgs = ['build', '--conditions=source', '--target=bun', '--format=esm', join(root, 'src', 'cli', 'extension-main.ts')];
const defines: string[] = [];
// Windows names a program by these wherever it asks a person about it, in the firewall's question among them; Bun writes them only on Windows.
if (values.os === 'win' && process.platform === 'win32') {
    const version = (process.env.RUIMTE_VERSION ?? '0.0.0').split(/[-+]/)[0];
    const metadata = [
        '--windows-title=Ruimte',
        '--windows-publisher=Bas Milius',
        '--windows-copyright=Copyright © 2026 Bas Milius',
        '--windows-description=Ruimte',
        `--windows-version=${version}.0`,
        `--windows-icon=${resolve(root, '../desktop/build/icon/AppIcon.ico')}`
    ];
    args.push(...metadata);
    bunRuntimeArgs.push(...metadata);
}
// A release believes the pinned statement keys and nothing else, whatever its environment holds.
defines.push('--define', 'process.env.RUIMTE_PULSAR_TEST_STATEMENT_KEY=""');
if (process.env.RUIMTE_VERSION) {
    defines.push('--define', `process.env.RUIMTE_VERSION=${JSON.stringify(process.env.RUIMTE_VERSION)}`);
}
// Only a release reports crashes (`src/telemetry/reporter.ts`); any other compile is stamped silent, whatever runs it later.
defines.push('--define', `process.env.RUIMTE_AOT=${JSON.stringify(aot ? '1' : '')}`);
defines.push('--define', `process.env.RUIMTE_TELEMETRY=${JSON.stringify(process.env.RUIMTE_TELEMETRY === '1' ? '1' : '')}`);
// The same id goes into the binary and into `ruimte.build` beside it, which is how the desktop app
// tells the daemon in its bundle from an older one still running as the background service.
const buildId = `${process.env.RUIMTE_VERSION ?? 'dev'}-${crypto.randomUUID()}`;
defines.push('--define', `process.env.RUIMTE_BUILD=${JSON.stringify(buildId)}`);
// A bundle on the JIT ships without its source map; `scripts/upload-source-map.ts` hands it to Observatory under this id.
// Compiled ahead of time, a stack trace names the source file and line by itself and there is no map.
const debugId = aot ? '' : crypto.randomUUID();
defines.push('--define', `process.env.RUIMTE_DEBUG_ID=${JSON.stringify(debugId)}`);
args.push(...defines);
extensionCliArgs.push(...defines);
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
    executable([...args, '--sourcemap=none'], binary),
    executable(bunRuntimeArgs, bunRuntime),
    run(['bun', ...extensionCliArgs, '--outfile', join(outDir, EXTENSION_CLI_FILE)], root),
    ...(aot ? [rm(symbolsDir, { recursive: true, force: true }).then(() => 0)] : [sourceMap()])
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
console.log(`Compiled ${binary}`);

async function executable(buildArgs: string[], outfile: string): Promise<number> {
    const exitCode = await run(['bun', ...buildArgs, '--outfile', outfile], root);

    if (exitCode !== 0 || values.os !== 'mac') {
        return exitCode;
    }

    // Bun 1.4 writes the bundle after signing, which leaves a signature the kernel refuses (SIGKILL on launch); an ad-hoc re-sign fixes it and a release signs again with the real identity anyway.
    return run(['codesign', '--sign', '-', '--force', outfile], root, 'ignore');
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
