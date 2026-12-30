import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { DesktopBridge, HapticPattern } from '@ruimte/desktop-bridge';
import { haptic, HAPTIC_GAP_MS } from '@/state/haptics';
import { useSettings } from '@/state/settings';

const scope = globalThis as unknown as { window?: { ruimteDesktop?: Partial<DesktopBridge> } };

let played: HapticPattern[];
// Each test starts well after the last tick of the one before.
let start = 0;

beforeEach(() => {
    played = [];
    start += 10_000;
    scope.window = {
        ruimteDesktop: { platform: 'darwin', trackpad: { haptic: (pattern) => played.push(pattern), onSmartZoom: () => () => {} } }
    };
});

afterEach(() => {
    delete scope.window;
    useSettings.getState().update({ trackpadHaptics: true });
});

describe('haptic', () => {
    test('ticks rather than buzzes when things line up in quick succession', () => {
        haptic('alignment', start);
        haptic('alignment', start + HAPTIC_GAP_MS - 1);
        haptic('level', start + HAPTIC_GAP_MS);

        expect(played).toEqual(['alignment', 'level']);
    });

    test('stays still once the person turned it off', () => {
        useSettings.getState().update({ trackpadHaptics: false });
        haptic('level', start);

        expect(played).toEqual([]);
    });
});
