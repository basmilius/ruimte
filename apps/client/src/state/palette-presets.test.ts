import { describe, expect, test } from 'bun:test';
import { contrastOf } from '@/canvas-model/contrast';
import { PALETTE_PRESETS, palettePresetFrom, presetTokens } from './palette-presets';

describe('palette presets', () => {
    // WCAG's 4.5:1 for every text a person reads, the muted kind included, on every ground it sits on.
    // The default is the theme's own values, which this file does not write.
    for (const preset of PALETTE_PRESETS.filter((entry) => entry !== 'default')) {
        for (const side of ['light', 'dark'] as const) {
            test(`${preset} on the ${side} side keeps text readable`, () => {
                const tokens = presetTokens(preset, side);
                for (const ground of ['bg', 'surface', 'surface-raised', 'surface-sunken'] as const) {
                    expect(contrastOf(tokens.text!, tokens[ground]!)).toBeGreaterThanOrEqual(4.5);
                    expect(contrastOf(tokens['text-muted']!, tokens[ground]!)).toBeGreaterThanOrEqual(4.5);
                }
                expect(contrastOf(tokens['term-fg']!, tokens['term-bg']!)).toBeGreaterThanOrEqual(4.5);
            });
        }
    }

    test('writes six-digit hex colors only', () => {
        for (const preset of PALETTE_PRESETS) {
            for (const value of Object.values(presetTokens(preset, 'dark'))) {
                expect(value).toMatch(/^#[0-9a-f]{6}$/);
            }
        }
    });

    test('a stored preset that is gone reads as the default', () => {
        expect(palettePresetFrom('stone')).toBe('stone');
        expect(palettePresetFrom('sepia')).toBe('default');
        expect(palettePresetFrom(undefined)).toBe('default');
    });
});
