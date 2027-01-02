import { describe, expect, test } from 'bun:test';
import { keyChord } from './key-chord.ts';

describe('a key chord', () => {
    test('holds its modifiers down around the key and lets them go in reverse', () => {
        expect(keyChord('Control+Shift+k').map(({ phase, key, modifiers }) => [phase, key, modifiers])).toEqual([
            ['down', 'Control', 2],
            ['down', 'Shift', 10],
            ['down', 'K', 10],
            ['up', 'K', 10],
            ['up', 'Shift', 2],
            ['up', 'Control', 0]
        ]);
    });

    test.each([
        ['enter', 'Enter', 'Enter'],
        ['Esc', 'Escape', 'Escape'],
        ['down', 'ArrowDown', 'ArrowDown'],
        ['Space', ' ', 'Space'],
        ['f5', 'F5', 'F5'],
        ['7', '7', 'Digit7'],
        ['/', '/', 'Slash'],
        ['Control++', '+', '']
    ])('%s presses %s', (chord, key, code) => {
        expect(keyChord(chord).find((input) => input.phase === 'down' && input.key === key)).toMatchObject({ key, code });
    });

    test.each(['Hyper+K', 'Entre'])('%s is no key', (chord) => {
        expect(() => keyChord(chord)).toThrow('is no key');
    });
});
