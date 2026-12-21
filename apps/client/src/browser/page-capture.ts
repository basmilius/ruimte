/*
 * Take screenshot and Record in a page's own menu. Capture is a feature above the browser (its sources read
 * the browser's pages), so the menu reaches it only through what `wiring` hands in here. Until then the
 * menu offers neither.
 */

export type PageCaptureKind = 'screenshot' | 'video';

export interface PageCapture {
    /* What this window can take of a page now. */
    ability(): { screenshot: boolean; video: boolean };

    /* Opens the picker with the page of this node or view already chosen. */
    open(kind: PageCaptureKind, pageId: string): void;
}

let provided: PageCapture | null = null;

export function providePageCapture(next: PageCapture | null): void {
    provided = next;
}

export function pageCapture(): PageCapture | null {
    return provided;
}
