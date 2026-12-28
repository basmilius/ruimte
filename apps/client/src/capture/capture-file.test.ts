import { describe, expect, test } from 'bun:test';
import { isCaptureName } from '@ruimte/desktop-bridge';
import { captureFileName } from './capture-file';

describe('captureFileName', () => {
    // A local time, so the name reads the same on every runner's time zone.
    const at = new Date(2026, 11, 17, 14, 3, 22);

    test('names a capture the way a Mac names a screenshot', () => {
        expect(captureFileName('iPhone 17 Pro', at, 'png')).toBe('iPhone 17 Pro 2026-12-17 at 14.03.22.png');
        expect(captureFileName('localhost:5173', at, 'mp4')).toBe('localhost-5173 2026-12-17 at 14.03.22.mp4');
    });

    test('pads the month, day and every part of the time', () => {
        expect(captureFileName('Pixel', new Date(2027, 0, 5, 9, 7, 4), 'mp4')).toBe('Pixel 2027-01-05 at 09.07.04.mp4');
    });

    test('makes a name the shell takes of any title, and never an empty or cut character', () => {
        for (const title of [
            'How does it work?',
            'Docs | Ruimte',
            '.env',
            '  ',
            '...',
            'a\tb\nc',
            '"<*>"',
            'x'.repeat(400),
            '\u{1f680}'.repeat(200),
            '\u6587'.repeat(200)
        ]) {
            const name = captureFileName(title, at, 'mp4');

            expect({ title, taken: isCaptureName(name, 'video/mp4') }).toEqual({ title, taken: true });
            expect(name).not.toContain('\ufffd');
        }

        expect(captureFileName('How does it work?', at, 'mp4')).toBe('How does it work 2026-12-17 at 14.03.22.mp4');
        expect(captureFileName('Docs | Ruimte', at, 'mp4')).toBe('Docs - Ruimte 2026-12-17 at 14.03.22.mp4');
        expect(captureFileName('.env', at, 'png')).toBe('env 2026-12-17 at 14.03.22.png');
        expect(captureFileName('?', at, 'png')).toBe('Ruimte 2026-12-17 at 14.03.22.png');
    });

    test('keeps no slash, backslash or colon a file system refuses', () => {
        expect(captureFileName('a/b\\c:d', at, 'png')).toBe('a-b-c-d 2026-12-17 at 14.03.22.png');
    });
});
