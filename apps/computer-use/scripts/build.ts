import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

/*
 * Builds the helper with Swift Package Manager and assembles the app around it.
 *
 *   bun scripts/build.ts                                         the dev app for this Mac into dist/, with `cu` inside and dist/cu beside it
 *   bun scripts/build.ts --variant release --arch arm64 --outdir <dir>
 *   bun scripts/build.ts --guardian-preview                      isolated, opt-in trial with a private dev helper
 *
 * Signs with the first Apple Development identity in the keychain, so the Accessibility and Screen
 * Recording grants survive a rebuild; `--identity` or RUIMTE_COMPUTER_USE_IDENTITY picks another,
 * and `-` signs ad hoc. A release is signed again by electron-builder with the app's Developer ID.
 */
const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
        variant: { type: 'string', default: 'dev' },
        'guardian-preview': { type: 'boolean', default: false },
        arch: { type: 'string', default: process.arch },
        outdir: { type: 'string' },
        identity: { type: 'string' }
    },
    strict: true
});

if (process.platform !== 'darwin') {
    console.log('Skipped the computer use helper: it is macOS only.');
    process.exit(0);
}

const swiftArch: Record<string, string> = { arm64: 'arm64', x64: 'x86_64' };
if (!['dev', 'release'].includes(values.variant) || !(values.arch in swiftArch)) {
    console.error('Usage: bun scripts/build.ts [--variant dev|release] [--arch arm64|x64] [--outdir <dir>] [--identity <name|hash|->]');
    process.exit(1);
}

const development = values.variant === 'dev';
const guardian = values['guardian-preview'];

if (guardian && !development) {
    throw new Error('The guardian preview is for development only.');
}

const root = resolve(import.meta.dir, '..');
const output = resolve(values.outdir ?? join(root, 'dist'));
const preview = join(output, 'Ruimte Guardian Preview.app');
// macOS can assign a manually added nested app's Accessibility grant to its container.
// The trial helper has its own identity and never serves ordinary Computer Use requests.
const name = guardian ? 'Ruimte Guardian Helper' : development ? 'Ruimte Computer Use Dev' : 'Ruimte Computer Use';
const bundleId = guardian ? 'app.ruimte.guardian-helper' : development ? 'app.ruimte.computer-use.dev' : 'app.ruimte.computer-use';
const app = join(output, `${name}.app`);
const executable = 'RuimteComputerUse';
const entitlements = join(root, 'Resources', 'entitlements.plist');

function run(command: string[], capture = false): string {
    const result = Bun.spawnSync(command, { cwd: root, stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'] });
    if (result.exitCode !== 0) {
        console.error(`${command.join(' ')} exited with ${result.exitCode}`);
        process.exit(result.exitCode || 1);
    }
    return result.stdout?.toString().trim() ?? '';
}

function signingIdentity(): { identity: string; label: string } {
    const explicit = values.identity ?? process.env.RUIMTE_COMPUTER_USE_IDENTITY;
    if (explicit) {
        return { identity: explicit, label: explicit === '-' ? 'ad hoc' : explicit };
    }
    const listing = Bun.spawnSync(['security', 'find-identity', '-v', '-p', 'codesigning']).stdout.toString();
    const match = listing.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(Apple Development: [^"]+)"/m);
    if (match?.[1] && match[2]) {
        return { identity: match[1], label: match[2] };
    }
    console.warn('No Apple Development identity in the keychain, so the helper is signed ad hoc: macOS asks for its grants again after every build.');
    return { identity: '-', label: 'ad hoc' };
}

const architecture = swiftArch[values.arch] ?? values.arch;
const swiftBuild = ['swift', 'build', '-c', 'release', '--arch', architecture];
const products = guardian ? [executable, 'GuardianPreview'] : development ? [executable, 'cu'] : [executable];
const binPath = run([...swiftBuild, '--show-bin-path'], true);
for (const product of products) {
    if (development || process.env.RUIMTE_SWIFT_CACHE_HIT !== 'true' || !existsSync(join(binPath, product))) {
        run([...swiftBuild, '--product', product]);
    }
}

// A dev helper still running keeps the old build until it quits.
const previousCu = join(app, 'Contents', 'MacOS', 'cu');

if (guardian) {
    await rm(preview, { recursive: true, force: true });
} else if (existsSync(previousCu)) {
    Bun.spawnSync([previousCu, 'quit'], { stdio: ['ignore', 'ignore', 'ignore'] });
}

await rm(app, { recursive: true, force: true });
const contents = join(app, 'Contents');
await mkdir(join(contents, 'MacOS'), { recursive: true });
await mkdir(join(contents, 'Resources'), { recursive: true });

const plist = join(contents, 'Info.plist');
await copyFile(join(root, 'Resources', 'Info.plist'), plist);
// A bundle version is numbers only, so a prerelease tag keeps its numeric part.
const version = process.env.RUIMTE_VERSION?.match(/^\d+\.\d+\.\d+/)?.[0] ?? '0.0.0';
const plistStrings: Record<string, string> = {
    CFBundleIdentifier: bundleId,
    CFBundleName: name,
    CFBundleDisplayName: name,
    CFBundleShortVersionString: version,
    CFBundleVersion: version
};
for (const [key, value] of Object.entries(plistStrings)) {
    run(['plutil', '-replace', key, '-string', value, plist]);
}

await copyFile(join(binPath, executable), join(contents, 'MacOS', executable));

if (development && !guardian) {
    await copyFile(join(binPath, 'cu'), join(contents, 'MacOS', 'cu'));
}
// System Settings lists the helper by this icon when a person grants it access.
const icon = join(root, '..', 'desktop', 'build', 'icon', 'AppIcon.icns');
if (existsSync(icon)) {
    await copyFile(icon, join(contents, 'Resources', 'AppIcon.icns'));
    run(['plutil', '-replace', 'CFBundleIconFile', '-string', 'AppIcon', plist]);
}

const { identity, label } = signingIdentity();
const sign = ['codesign', '--force', '--options', 'runtime', '--timestamp=none', '--entitlements', entitlements, '--sign', identity];

if (development && !guardian) {
    run([...sign, '--identifier', `${bundleId}.cu`, join(contents, 'MacOS', 'cu')]);
}
run([...sign, app]);
run(['codesign', '--verify', '--strict', '--deep', app]);

if (guardian) {
    const shell = join(preview, 'Contents');
    const info = join(shell, 'Info.plist');
    await mkdir(join(shell, 'MacOS'), { recursive: true });
    await copyFile(join(binPath, 'GuardianPreview'), join(shell, 'MacOS', 'GuardianPreview'));
    await copyFile(plist, info);

    for (const [key, value] of Object.entries({
        CFBundleIdentifier: 'app.ruimte.guardian-preview',
        CFBundleName: 'Ruimte Guardian Preview',
        CFBundleDisplayName: 'Ruimte Guardian Preview',
        CFBundleExecutable: 'GuardianPreview'
    })) {
        run(['plutil', '-replace', key, '-string', value, info]);
    }

    run(['plutil', '-remove', 'LSUIElement', info]);

    if (existsSync(icon)) {
        await mkdir(join(shell, 'Resources'), { recursive: true });
        await copyFile(icon, join(shell, 'Resources', 'AppIcon.icns'));
    }

    const pluginName = 'RuimteGuardianAuthorization';
    const plugin = join(shell, 'PlugIns', `${pluginName}.bundle`);
    const pluginContents = join(plugin, 'Contents');
    const pluginInfo = join(pluginContents, 'Info.plist');
    await mkdir(join(pluginContents, 'MacOS'), { recursive: true });
    await copyFile(join(root, 'Resources', 'GuardianAuthorization.plist'), pluginInfo);
    run(['plutil', '-replace', 'CFBundleShortVersionString', '-string', version, pluginInfo]);
    run(['plutil', '-replace', 'CFBundleVersion', '-string', version, pluginInfo]);

    run([
        'xcrun',
        'clang',
        '-arch',
        architecture,
        '-mmacosx-version-min=26.0',
        '-bundle',
        '-fobjc-arc',
        '-framework',
        'Foundation',
        '-framework',
        'Security',
        '-framework',
        'LocalAuthentication',
        join(root, 'Sources', 'GuardianAuthorization', 'Plugin.m'),
        '-o',
        join(pluginContents, 'MacOS', pluginName)
    ]);

    run([...sign, plugin]);
    run([...sign, preview]);
    run(['codesign', '--verify', '--strict', '--deep', preview]);
    console.log(`Built ${preview}`);
} else if (development) {
    const link = join(output, 'cu');
    await rm(link, { force: true });
    await symlink(join(`${name}.app`, 'Contents', 'MacOS', 'cu'), link);
}
console.log(`Built ${app} (${bundleId}, signed ${label})`);
