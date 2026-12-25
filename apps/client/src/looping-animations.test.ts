import { describe, expect, test } from 'bun:test';

const STYLES = await Bun.file(new URL('./styles.css', import.meta.url)).text();
const SPINNER_STEPS_PER_SECOND = 15;

/* How many of a `Spinner`'s steps one step of the animation takes, where `segment` is the part of its cycle between two keyframes. */
function spinnerStepsPerStep(name: string, segment: number): number | null {
    const found = STYLES.match(new RegExp(`animation: ${name} (?:calc\\((\\d+)s / (\\d+)\\)|([\\d.]+)s) steps\\((\\d+)\\) infinite;`));

    if (found === null) {
        return null;
    }

    const [, dividend, divisor, seconds, steps] = found;
    const cycle = seconds === undefined ? Number(dividend) / Number(divisor) : Number(seconds);

    return Number((((cycle * segment) / Number(steps)) * SPINNER_STEPS_PER_SECOND).toFixed(6));
}

describe('an animation that loops while an agent works', () => {
    test('steps as often as a spinner or a whole number of times less, so the window draws no frame of its own for it', () => {
        expect(spinnerStepsPerStep('design-shine', 1)).toBe(1);
        expect(spinnerStepsPerStep('status-pulse', 0.25)).toBe(2);
    });
});
