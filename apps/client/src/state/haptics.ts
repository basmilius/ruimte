import type { HapticPattern } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { useSettings } from '@/state/settings';

/* A drag over a crowded canvas lines up with something at every step, which would buzz instead of tick. */
export const HAPTIC_GAP_MS = 80;

let playedAt = -Infinity;

/* A tick in the trackpad; nothing where the shell has none or the person turned it off. */
export function haptic(pattern: HapticPattern, now = performance.now()): void {
    const trackpad = desktop()?.trackpad;

    if (trackpad === undefined || !useSettings.getState().trackpadHaptics || (now >= playedAt && now - playedAt < HAPTIC_GAP_MS)) {
        return;
    }

    playedAt = now;
    trackpad.haptic(pattern);
}
