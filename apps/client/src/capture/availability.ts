import { useSyncExternalStore } from 'react';
import { captureServices, subscribeCaptureServices } from '@/capture/ports';
import type { CaptureAim, CaptureKind } from '@/capture/types';
import { desktop } from '@/desktop/bridge';
import { IS_STATION } from '@/station';

/*
 * Whether this window can take a screenshot or a recording, each on its own: a shell that only captures
 * pages still takes a screenshot of a page. Station and a browser tab have no shell, so neither, and a
 * streamed page (`BrowserStream`) only draws where there is no shell.
 */

function shellCapturesWindow(): boolean {
    return !IS_STATION && typeof desktop()?.captureWindow === 'function';
}

function shellCapturesPages(): boolean {
    return !IS_STATION && typeof desktop()?.capturePage === 'function';
}

export function canTakeScreenshots(): boolean {
    return captureServices() !== null && (shellCapturesWindow() || shellCapturesPages());
}

/* A page of a browser node is captured through its guest; anything else through the window. */
export function canScreenshot(aim: CaptureAim, isPage: boolean): boolean {
    if (captureServices() === null) {
        return false;
    }

    return shellCapturesWindow() || (aim.kind === 'node' && isPage && shellCapturesPages());
}

export function canRecord(): boolean {
    const bridge = desktop();

    return (
        !IS_STATION &&
        captureServices() !== null &&
        bridge !== null &&
        typeof bridge.armCapture === 'function' &&
        typeof bridge.endCapture === 'function' &&
        bridge.captureFiles !== undefined
    );
}

export function canCapture(kind: CaptureKind): boolean {
    return kind === 'video' ? canRecord() : canTakeScreenshots();
}

export interface CaptureAbility {
    screenshot: boolean;
    video: boolean;
}

const NONE: CaptureAbility = { screenshot: false, video: false };
let known: CaptureAbility = NONE;

/* One object per answer, so `useSyncExternalStore` sees no change until there is one. */
function ability(): CaptureAbility {
    const screenshot = canTakeScreenshots();
    const video = canRecord();

    if (screenshot !== known.screenshot || video !== known.video) {
        known = { screenshot, video };
    }

    return known;
}

/* The shell does not change under a window, but the services arrive with the wiring. */
export function useCaptureAbility(): CaptureAbility {
    return useSyncExternalStore(subscribeCaptureServices, ability, ability);
}
