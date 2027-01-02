import { execFile, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

/*
 * Renders `assets/AppIcon.icon` into `assets/AppIcon.export`, the images Icon Composer's own export writes, and
 * copies the ones the client, the web clients and the iPhone app show. `ictool` comes with Xcode 26 and later.
 *
 *   bun scripts/icon-images.ts
 */
const WORKERS = 6;

const RENDITIONS = ['Default', 'Dark', 'TintedLight', 'TintedDark', 'ClearLight', 'ClearDark'];

const POINTS_BY_SCALE: ReadonlyArray<readonly [scale: number, points: readonly number[]]> = [
    [1, [16, 32, 128, 256, 512, 1024]],
    [2, [16, 20, 29, 32, 38, 40, 60, 64, 68, 76, 83.5, 128, 256]],
    [3, [20, 29, 38, 40, 60, 64]]
];

/* By path from the root of the repository. */
const COPIES: Readonly<Record<string, string>> = {
    'apps/client/src/ui/app-icon/app-icon-64.png': 'Default-32@2x',
    'apps/client/src/ui/app-icon/app-icon-128.png': 'Default-64@2x',
    'apps/client/src/ui/app-icon/app-icon-256.png': 'Default-128@2x',
    'apps/client/src/ui/app-icon/app-icon-dark-64.png': 'Dark-32@2x',
    'apps/client/src/ui/app-icon/app-icon-dark-128.png': 'Dark-64@2x',
    'apps/client/src/ui/app-icon/app-icon-dark-256.png': 'Dark-128@2x',
    'apps/ios/App/Assets.xcassets/RuimteLogo.imageset/app-icon.png': 'Default-256@2x',
    'apps/ios/App/Assets.xcassets/RuimteLogo.imageset/app-icon-dark.png': 'Dark-256@2x',
    'apps/bench/public/apple-icon.png': 'Default-60@3x',
    'apps/site/src/app/apple-icon.png': 'Default-60@3x',
    'apps/station/public/apple-touch-icon.png': 'Default-60@3x',
    'apps/station/public/icon-192.png': 'Default-64@3x',
    'apps/station/public/icon-512.png': 'Default-256@2x',
    'apps/station/public/icon-1024.png': 'Default-1024@1x'
};

const root = join(import.meta.dirname, '..', '..', '..');
const source = join(root, 'assets', 'AppIcon.icon');
const out = join(root, 'assets', 'AppIcon.export', 'AppIcon Exports');

const xcode = spawnSync('xcode-select', ['-p'], { encoding: 'utf8' }).stdout.trim();
const ictool = join(xcode, '..', 'Applications', 'Icon Composer.app', 'Contents', 'Executables', 'ictool');

function fileOf(image: string): string {
    return join(out, `AppIcon-iOS-${image}.png`);
}

async function render(image: string, rendition: string, points: number, scale: number): Promise<void> {
    const size = String(points);
    const options = ['--platform', 'iOS', '--rendition', rendition, '--width', size, '--height', size, '--scale', String(scale)];

    await promisify(execFile)(ictool, [source, '--export-image', '--output-file', fileOf(image), ...options]);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const renders = RENDITIONS.flatMap((rendition) =>
    POINTS_BY_SCALE.flatMap(([scale, sizes]) => sizes.map((points) => () => render(`${rendition}-${points}@${scale}x`, rendition, points, scale)))
);

await Promise.all(
    Array.from({ length: WORKERS }, async () => {
        for (let next = renders.shift(); next !== undefined; next = renders.shift()) {
            await next();
        }
    })
);

for (const [target, image] of Object.entries(COPIES)) {
    copyFileSync(fileOf(image), join(root, target));
}

console.log(`Rendered the icon into ${out}`);
