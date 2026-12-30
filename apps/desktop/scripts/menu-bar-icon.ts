import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/*
 * Draws the mark for the macOS menu bar out of the svg the iPhone app shows. macOS reads the size of an
 * item off the image, so there is one of 18 points, and one at `@2x` for a sharp screen.
 *
 *   bun scripts/menu-bar-icon.ts
 */
const POINTS = 18;

const root = join(import.meta.dirname, '..');
const source = join(root, '..', 'ios', 'App', 'Assets.xcassets', 'RuimteMark.imageset', 'RuimteMark.svg');

for (const [suffix, scale] of [
    ['', 1],
    ['@2x', 2]
] as const) {
    const size = String(POINTS * scale);
    const out = join(root, 'assets', `MenuBarTemplate${suffix}.png`);
    const drawn = spawnSync('sips', ['-s', 'format', 'png', '-z', size, size, source, '--out', out], { stdio: 'ignore' });

    if (drawn.status !== 0) {
        console.error(`sips could not draw ${source} at ${size} px`);
        process.exit(drawn.status ?? 1);
    }

    console.log(`Wrote ${out}`);
}
