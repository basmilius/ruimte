import type { CaptureAim, CaptureRecorder, SavedCapture, SourceOpener } from '@/capture/types';

/*
 * What the controls take from the rest of the capture: the recorder, the sources behind the picker and
 * where a screenshot goes. The controls are built apart from both, so they reach them only through here, and
 * `wiring` hands the real ones in. Until it did, nothing offers a capture.
 */

/* The sources a person points at in the picker. */
export interface CaptureSources {
    openerFor(aim: CaptureAim): SourceOpener;

    /* A png of what the aim shows now. */
    screenshotOf(aim: CaptureAim): Promise<Uint8Array>;

    /* What the controls and the file name call it, such as the title of the view or node. */
    labelOf(aim: CaptureAim): string;

    /* What lies under a point of the window, in CSS pixels; the window itself where nothing smaller does. */
    aimAtPoint(x: number, y: number): CaptureAim;

    /* Where the aim is drawn now, in CSS pixels of the window, or null when it is not on screen. */
    aimRect(aim: CaptureAim): DOMRect | null;
}

/* Where a screenshot goes once it is taken: into the folder a person set and, when asked, onto the clipboard. */
export interface CaptureOutput {
    saveScreenshot(png: Uint8Array, label: string, copy: boolean): Promise<SavedCapture>;

    /* Another copy wherever a person chooses, through the shell's save dialog; absent where the shell has none. */
    saveAs?(saved: SavedCapture): Promise<void>;
}

export interface CaptureServices {
    recorder: CaptureRecorder;
    sources: CaptureSources;
    output: CaptureOutput;
}

let services: CaptureServices | null = null;
const listeners = new Set<() => void>();

export function provideCaptureServices(next: CaptureServices | null): void {
    services = next;

    for (const listener of listeners) {
        listener();
    }
}

export function captureServices(): CaptureServices | null {
    return services;
}

/* For `useSyncExternalStore`, so a control that showed nothing before the wiring ran shows up after it. */
export function subscribeCaptureServices(listener: () => void): () => void {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}
