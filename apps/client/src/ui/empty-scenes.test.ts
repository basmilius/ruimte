import { describe, expect, test } from 'bun:test';

const SHARED = await Bun.file(Bun.resolveSync('@adecore/ui/theme.css', import.meta.dir)).text();
const OWN = await Bun.file(new URL('./empty-scenes.css', import.meta.url)).text();
const STYLES = SHARED.slice(SHARED.indexOf('.scene {')) + OWN;
const ROUNDS = Number(OWN.match(/^\.scene \* \{[^}]*animation-iteration-count: ([\d.]+);/m)?.[1]);

// The second hand of the clock sweeps all round, so it has no end state to stop in.
const SWEEPS = ['routines-scene-second'];

const animations = [...STYLES.matchAll(/animation: ([\w-]*scene-[\w-]+) ([^;]+);/g)].map(([, name, timing]) => ({ name: name!, timing: timing! }));

/* The declarations of the last keyframe up to `percent` and the first one after it. */
function keyframesAround(name: string, percent: number): [string, string] {
    const body = STYLES.match(new RegExp(`@keyframes ${name} \\{((?:[^{}]*\\{[^}]*\\})*)`))![1]!;
    const frames = [...body.matchAll(/([^{}]+)\{([^}]*)\}/g)]
        .flatMap(([, selectors, declarations]) =>
            selectors!.split(',').map((selector) => ({
                at: Number.parseFloat(selector.trim().replace('from', '0').replace('to', '100')),
                declarations: declarations!.replace(/\s+/g, ' ').trim()
            }))
        )
        .sort((left, right) => left.at - right.at);

    return [frames.findLast((frame) => frame.at <= percent)!.declarations, frames.find((frame) => frame.at > percent)!.declarations];
}

describe('the drawing of an empty panel', () => {
    test('plays every part at one pace, so all of them stop together', () => {
        expect(animations.length).toBeGreaterThan(0);
        expect(animations.filter(({ timing }) => !/^8s (?:[a-z-]+(?:\([^;]*\))? )?infinite$/.test(timing))).toEqual([]);
    });

    test('stops where no part is halfway a move or a fade', () => {
        const percent = (ROUNDS % 1) * 100;
        const moving = animations.filter(({ name }) => {
            const [before, after] = keyframesAround(name, percent);

            return before !== after;
        });

        expect([...new Set(moving.map(({ name }) => name))]).toEqual(SWEEPS);
    });
});
