import { describe, expect, test } from 'bun:test';
import { fakeStorageTarget } from '../../testing/storage-target';
import { followOtherWindows } from './other-windows';

describe('followOtherWindows', () => {
    test('reads again when another window writes the key or clears the storage, and not for another key', () => {
        const otherWindows = fakeStorageTarget();
        let reads = 0;
        followOtherWindows('ruimte.settings', () => reads++, otherWindows.target);
        otherWindows.write('ruimte.theme');
        expect(reads).toBe(0);
        otherWindows.write('ruimte.settings');
        otherWindows.write(null);
        expect(reads).toBe(2);
    });

    test('stops listening when asked, and does nothing where there is no page', () => {
        const otherWindows = fakeStorageTarget();
        const stop = followOtherWindows('ruimte.settings', () => undefined, otherWindows.target);
        expect(otherWindows.size).toBe(1);
        stop();
        expect(otherWindows.size).toBe(0);
        expect(() => followOtherWindows('ruimte.settings', () => undefined, null)()).not.toThrow();
    });
});
