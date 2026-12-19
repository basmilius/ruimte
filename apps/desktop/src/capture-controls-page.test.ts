import { describe, expect, test } from 'bun:test';
import { controlsPageHtml, controlsWords, formatElapsed, parseControlsState } from './capture-controls-page';

describe('formatElapsed', () => {
    test('reads as a timer', () => {
        expect(formatElapsed(0)).toBe('0:00');
        expect(formatElapsed(7_900)).toBe('0:07');
        expect(formatElapsed(754_000)).toBe('12:34');
        expect(formatElapsed(3_723_000)).toBe('1:02:03');
    });

    test('a clock behind the start reads zero', () => {
        expect(formatElapsed(-500)).toBe('0:00');
    });
});

describe('parseControlsState', () => {
    test('takes a start and a label', () => {
        expect(parseControlsState({ startedAt: 1_700_000_000_000, label: 'Canvas' })).toEqual({ startedAt: 1_700_000_000_000, label: 'Canvas' });
        expect(parseControlsState({ startedAt: 1, label: 'x'.repeat(500) })?.label).toHaveLength(200);
    });

    test('refuses anything else', () => {
        for (const value of [
            null,
            'state',
            {},
            { startedAt: '1', label: 'a' },
            { startedAt: Number.NaN, label: 'a' },
            { startedAt: -1, label: 'a' },
            { startedAt: 1 }
        ]) {
            expect(parseControlsState(value)).toBeNull();
        }
    });
});

describe('controlsPageHtml', () => {
    test('allows no script, only its own style', () => {
        const html = controlsPageHtml(controlsWords('en'));
        expect(html).toContain(`content="default-src 'none'; style-src 'unsafe-inline'"`);
        expect(html).not.toContain('<script');
    });

    test('speaks the interface language, English unless Dutch', () => {
        expect(controlsPageHtml(controlsWords('nl-NL'))).toContain('aria-label="Opname stoppen"');
        expect(controlsPageHtml(controlsWords('nl'))).toContain('<html lang="nl">');
        expect(controlsPageHtml(controlsWords('de'))).toContain('aria-label="Stop recording"');
        expect(controlsPageHtml(controlsWords(undefined))).toContain('<title>Recording</title>');
    });
});
