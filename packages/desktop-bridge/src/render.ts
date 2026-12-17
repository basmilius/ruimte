import type { RenderPaperSize } from '@ruimte/contracts';

/*
 * What a page hands the shell to print in the hidden render window, and what comes back. The page's
 * snapshot is the whole document: one static html string with every image and font inside it, under its
 * own `@page` rules. The page options are for a document without `@page`, since its rules win.
 */

export interface RenderPage {
    size: RenderPaperSize;
    landscape: boolean;
    /* `none` prints edge to edge; `default` leaves the margins to the document's `@page`. */
    margins: 'default' | 'none';
}

export interface RenderDocumentRequest {
    format: 'pdf';
    html: string;
    page: RenderPage;
}

/* `limit`: the document or the queue is too large. `timeout`: not printed within the deadline. `failed`: anything else, with why. */
export type RenderErrorCode = 'limit' | 'timeout' | 'failed';

export type RenderDocumentResult = { ok: true; bytes: Uint8Array } | { ok: false; code: RenderErrorCode; message: string };

/* Measured in UTF-8 bytes of the html, as the snapshot measures it. */
export const RENDER_DOCUMENT_MAX_BYTES = 32 * 1024 * 1024;
