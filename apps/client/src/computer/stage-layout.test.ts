import { describe, expect, test } from 'bun:test';
import { stageBox } from './stage-layout';
import { followFrame } from './use-computer-frame';

const WINDOW = { width: 1800, height: 1200, scale: 2, cursor: { x: 0.5, y: 0.5, state: 'click' } };

describe('where the window of an agent goes in its card', () => {
    test('is whole and in the middle, and never larger than on the Mac', () => {
        expect(stageBox({ width: 524, height: 320 }, WINDOW, false)).toEqual({ left: 40, top: 12, width: 444, height: 296 });
        expect(stageBox({ width: 524, height: 320 }, { ...WINDOW, width: 400, height: 200 }, false)).toEqual({ left: 162, top: 110, width: 200, height: 100 });
    });

    test('is the part around the cursor in a close-up, without going past the edges of the window', () => {
        const room = { width: 330, height: 208 };
        expect(stageBox(room, WINDOW, true)).toEqual({ left: -217, top: -151, width: 765, height: 510 });
        expect(stageBox(room, { ...WINDOW, cursor: { x: 1, y: 0, state: 'click' } }, true)).toMatchObject({ left: -435, top: 0 });
    });
});

describe('the picture that follows another', () => {
    const picture = { image: 'AAAA', stamp: 'a1', width: 10, height: 10, scale: 1, title: null, cursor: null, still: false };

    test('keeps the bytes of one that did not change, and is the same object when nothing did', () => {
        const before = { locked: false, picture };
        expect(followFrame(before, { locked: false, picture: { ...picture, image: null } })).toBe(before);
        const moved = followFrame(before, { locked: false, picture: { ...picture, image: null, cursor: { x: 0, y: 0, state: 'move' } } });
        expect(moved.picture).toMatchObject({ image: 'AAAA', cursor: { x: 0, y: 0 } });
    });

    test('stays under a lock, and goes with the window', () => {
        const before = { locked: false, picture };
        expect(followFrame(before, { locked: true, picture: null })).toEqual({ locked: true, picture });
        expect(followFrame(before, { locked: false, picture: null }).picture).toBeNull();
    });
});
