import { describe, expect, test } from 'bun:test';
import { patternOf, windowNumberOf } from './trackpad';

describe('patternOf', () => {
    test('takes only the patterns of the bridge, as macOS numbers them', () => {
        expect(patternOf('alignment')).toBe(1);
        expect(patternOf('level')).toBe(2);
        expect(patternOf('toString')).toBeNull();
        expect(patternOf(1)).toBeNull();
    });
});

describe('windowNumberOf', () => {
    test('reads the window out of a media source id', () => {
        expect(windowNumberOf('window:27488:0')).toBe(27488);
        expect(windowNumberOf('screen:1:0')).toBeNull();
    });
});
