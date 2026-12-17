import { describe, expect, test } from 'bun:test';
import { captureErrorText, problemText } from './problems';
import { CaptureError } from './recorder';

describe('capture problems', () => {
    test('says why a recording ended in words, and passes on what it does not know', () => {
        expect(problemText('source-gone')).toBe('what it recorded was closed');
        expect(problemText('source-hidden')).toBe('what it recorded is no longer on screen');
        expect(problemText('Something else')).toBe('Something else');
    });

    test('words the codes of the recorder, the sources and the shell', () => {
        expect(captureErrorText(new CaptureError('encoder-failed'))).toBe('This computer could not encode the video.');
        expect(captureErrorText(new Error('capture-target-hidden'))).toBe('What was chosen is not on screen. Bring it into view and try again.');
        expect(captureErrorText(new Error("Error invoking remote method 'capture:window': UnknownVizError"))).toBe(
            'macOS did not draw the window. Bring it to the front and try again.'
        );
        expect(captureErrorText(new Error('Disk full'))).toBe('Disk full');
    });
});
