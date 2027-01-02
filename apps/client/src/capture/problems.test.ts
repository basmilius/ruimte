import { describe, expect, test } from 'bun:test';
import { captureErrorText } from './problems';
import { CaptureError } from './recorder';

describe('capture problems', () => {
    test('words the codes it knows and passes on what it does not', () => {
        expect(captureErrorText(new CaptureError('encoder-failed'))).toBe('This computer could not make the video.');
        expect(captureErrorText(new Error('capture-target-hidden'))).toBe('That is not on screen. Bring it into view and try again.');
        for (const code of ['page-gone', 'page-hidden', 'page-not-drawn']) {
            expect(captureErrorText(new Error(code))).toBe('That is not on screen. Bring it into view and try again.');
        }

        expect(captureErrorText(new Error("Error invoking remote method 'capture:window': UnknownVizError"))).toBe(
            'Bring the window to the front and try again.'
        );
        expect(captureErrorText(new Error('Disk full'))).toBe('Disk full');
    });
});
