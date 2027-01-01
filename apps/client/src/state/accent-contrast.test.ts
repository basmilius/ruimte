import { describe, expect, test } from 'bun:test';
import { NODE_ACCENTS } from '@/canvas-model/accents';
import { contrastOf } from '@/canvas-model/contrast';
import { accentContrast, THEME_SURFACE } from './accent-contrast';

const COLORS = [
    ...NODE_ACCENTS.map((entry) => ({ name: entry.id as string, color: entry.color })),
    { name: 'near-white', color: '#fafafa' },
    { name: 'near-black', color: '#0a0a0a' }
];

describe('the contrast ratio', () => {
    test('is 21 between black and white and 1 for one color', () => {
        expect(contrastOf('#000000', '#ffffff')).toBeCloseTo(21, 5);
        expect(contrastOf('#7c74ff', '#7c74ff')).toBe(1);
    });

    test('is what WCAG gives for a mid gray and for one pure channel', () => {
        expect(contrastOf('#777777', '#ffffff')).toBeCloseTo(4.478, 3);
        expect(contrastOf('#ff0000', '#ffffff')).toBeCloseTo(3.998, 3);
        expect(contrastOf('#0000ff', '#ffffff')).toBeCloseTo(8.592, 3);
    });
});

/* The same table is in `AgentTagTests.swift`: a project's color wears the same words in Ruimte and at the cursor on the Mac. */
describe('the text on a color', () => {
    test.each([
        ['#155dfc', '#ffffff'],
        ['#7c74ff', '#18181b'],
        ['#f5b83d', '#18181b'],
        ['#e5484d', '#18181b'],
        ['#30a46c', '#18181b'],
        ['#8e4ec6', '#ffffff'],
        ['#000000', '#ffffff'],
        ['#ffffff', '#18181b'],
        ['#767676', '#ffffff']
    ])('on %s is %s', (color, text) => {
        expect(accentContrast(color, THEME_SURFACE.light, 'light').text).toBe(text);
    });
});

describe('the accent on a surface', () => {
    describe.each(['light', 'dark'] as const)('on %s', (side) => {
        test.each(COLORS)('reaches 3:1 for $name, and stays the color when it already does', ({ color }) => {
            const { onSurface } = accentContrast(color, THEME_SURFACE[side], side);

            expect(contrastOf(onSurface, THEME_SURFACE[side])).toBeGreaterThanOrEqual(3);

            if (contrastOf(color, THEME_SURFACE[side]) >= 3) {
                expect(onSurface).toBe(color);
            }
        });
    });

    test('mixes toward black on light and toward white on dark, only where the color fails', () => {
        const yellow = NODE_ACCENTS.find((entry) => entry.id === 'yellow')!.color;
        const indigo = NODE_ACCENTS.find((entry) => entry.id === 'indigo')!.color;

        expect(accentContrast(yellow, THEME_SURFACE.light, 'light').onSurface).not.toBe(yellow);
        expect(accentContrast(yellow, THEME_SURFACE.dark, 'dark').onSurface).toBe(yellow);
        expect(accentContrast(indigo, THEME_SURFACE.dark, 'dark').onSurface).not.toBe(indigo);
        expect(accentContrast(indigo, THEME_SURFACE.light, 'light').onSurface).toBe(indigo);
        expect(accentContrast('#fafafa', THEME_SURFACE.light, 'light').onSurface).not.toBe('#fafafa');
        expect(accentContrast('#0a0a0a', THEME_SURFACE.dark, 'dark').onSurface).not.toBe('#0a0a0a');
    });

    test('follows the surface it is given', () => {
        // Reaches 3:1 on white and just misses it on a cream ground.
        const green = '#5ea500';

        expect(accentContrast(green, '#ffffff', 'light').onSurface).toBe(green);
        expect(accentContrast(green, '#fefce8', 'light').onSurface).not.toBe(green);
    });
});
