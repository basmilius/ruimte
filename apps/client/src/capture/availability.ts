import { useSyncExternalStore } from 'react';
import { captureServices, subscribeCaptureServices } from '@/capture/ports';
import type { CaptureAim, CaptureKind } from '@/capture/types';
import { desktop } from '@/desktop/bridge';
import { IS_STATION } from '@/station';

/*
 * Whether this window can take a picture or a recording, each on its own: a shell that only photographs
 * pages still takes a picture of a page. Station and a browser tab have no shell, so neither, and a
 * streamed page (`BrowserStream`) only draws where there is no shell.
 */

function shellPicturesWindow(): boolean {
    return !IS_STATION && typeof desktop()?.captureWindow === 'function';
}

function shellPicturesPages(): boolean {
    return !IS_STATION && typeof desktop()?.capturePage === 'function';
}

export function canTakePictures(): boolean {
    return captureServices() !== null && (shellPicturesWindow() || shellPicturesPages());
}

/* A page of a browser node is photographed through its guest; anything else through the window. */
export function canPicture(aim: CaptureAim, isPage: boolean): boolean {
    if (captureServices() === null) {
        return false;
    }

    return shellPicturesWindow() || (aim.kind === 'node' && isPage && shellPicturesPages());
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
    return kind === 'video' ? canRecord() : canTakePictures();
}

export interface CaptureAbility {
    photo: boolean;
    video: boolean;
}

const NONE: CaptureAbility = { photo: false, video: false };
let known: CaptureAbility = NONE;

/* One object per answer, so `useSyncExternalStore` sees no change until there is one. */
function ability(): CaptureAbility {
    const photo = canTakePictures();
    const video = canRecord();

    if (photo !== known.photo || video !== known.video) {
        known = { photo, video };
    }

    return known;
}

/* The shell does not change under a window, but the services arrive with the wiring. */
export function useCaptureAbility(): CaptureAbility {
    return useSyncExternalStore(subscribeCaptureServices, ability, ability);
}
