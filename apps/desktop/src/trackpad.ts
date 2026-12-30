import { existsSync } from 'node:fs';
import type { HapticPattern } from '@ruimte/desktop-bridge';

/* What `native/trackpad.m` exports. */
interface TrackpadModule {
    perform(pattern: number): boolean;
    watchSmartZoom(report: (windowNumber: number, x: number, y: number) => void): boolean;
}

/* The values of `NSHapticFeedbackPattern`. */
const PATTERNS: Record<HapticPattern, number> = { alignment: 1, level: 2 };

export function patternOf(value: unknown): number | null {
    return typeof value === 'string' && Object.hasOwn(PATTERNS, value) ? PATTERNS[value as HapticPattern] : null;
}

/* The number AppKit knows a window by, from Electron's `getMediaSourceId()`, such as `window:1234:0`. */
export function windowNumberOf(mediaSourceId: string): number | null {
    const match = /^window:(\d+):/.exec(mediaSourceId);

    return match === null ? null : Number(match[1]);
}

/*
 * Null off macOS and when the file is missing or does not load. A trackpad without haptics is no reason for the
 * app not to start, so a broken module is only logged.
 */
export function loadTrackpad(path: string): TrackpadModule | null {
    if (process.platform !== 'darwin' || !existsSync(path)) {
        return null;
    }

    const loaded = { exports: {} as TrackpadModule };

    try {
        process.dlopen(loaded, path);
    } catch (error) {
        console.error('[trackpad]', error);

        return null;
    }

    return loaded.exports;
}
