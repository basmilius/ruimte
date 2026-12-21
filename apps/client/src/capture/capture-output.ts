import type { CaptureFilesBridge, DesktopBridge } from '@ruimte/desktop-bridge';
import { desktop } from '@/desktop/bridge';
import { saveBlob } from '@/download';
import { fireAndForget } from '@/transport-api/transport';
import { captureFileName } from './capture-file';
import type { CaptureOutput } from './ports';

/* The most `captureFiles.write` takes at once; a larger piece ends the write. */
export const CAPTURE_PIECE_BYTES = 1024 * 1024;

/* A write that was given up halfway because the person discarded what it wrote. */
export class CaptureWriteAbandoned extends Error {
    constructor() {
        super('The capture was discarded while it was written');
    }
}

/*
 * Writes a capture through the shell piece by piece. Each piece is a copy, not a view: a view crosses to
 * the shell with the whole buffer under it. `stillWanted` is asked after every piece, so a discard stops
 * the write and leaves nothing under the name.
 */
export async function writeCaptureFile(
    files: CaptureFilesBridge,
    name: string,
    mime: string,
    bytes: Uint8Array,
    stillWanted: () => boolean = () => true
): Promise<string> {
    const id = await files.begin(name, mime);

    try {
        for (let offset = 0; offset < bytes.byteLength; offset += CAPTURE_PIECE_BYTES) {
            await files.write(id, bytes.slice(offset, offset + CAPTURE_PIECE_BYTES));

            if (!stillWanted()) {
                throw new CaptureWriteAbandoned();
            }
        }

        return await files.end(id);
    } catch (error) {
        fireAndForget('captureFiles.abort', files.abort(id));

        throw error;
    }
}

export interface KeptScreenshot {
    /* Where it was written; null on a desktop without `captureFiles`, which asked where. */
    path: string | null;

    /* Only true once the clipboard took it. */
    copied: boolean;

    /* The clipboard may still hold it. */
    saveFailed: boolean;
}

export interface ScreenshotDeps {
    bridge(): DesktopBridge | null;

    /* Null where the page has no clipboard. */
    copyImage: ((png: Promise<Blob>) => Promise<void>) | null;

    saveBlob(blob: Blob, name: string, mime: string): Promise<void>;
}

const browserDeps: ScreenshotDeps = {
    bridge: desktop,
    copyImage: (png) => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]),
    saveBlob
};

function pngBlob(bytes: Uint8Array): Blob {
    return new Blob([bytes.slice()], { type: 'image/png' });
}

async function copyOrFalse(copyImage: (png: Promise<Blob>) => Promise<void>, png: Promise<Blob>): Promise<boolean> {
    try {
        await copyImage(png);

        return true;
    } catch {
        return false;
    }
}

/*
 * Puts a screenshot on the clipboard as an image and saves it. The clipboard takes a promise
 * at once, so the page's permission to write it holds while the shell takes the screenshot. A desktop
 * without `captureFiles` only copies it and saves it the old way. Fails only when there is no screenshot.
 */
export async function keepScreenshot(png: Promise<Uint8Array | null>, title: string, at: Date, deps: ScreenshotDeps = browserDeps): Promise<KeptScreenshot> {
    const taken = png.then((bytes) => {
        if (bytes === null || bytes.byteLength === 0) {
            throw new Error('No screenshot was taken');
        }

        return bytes;
    });

    const copying = deps.copyImage === null ? Promise.resolve(false) : copyOrFalse(deps.copyImage, taken.then(pngBlob));
    let bytes: Uint8Array;

    try {
        bytes = await taken;
    } catch (error) {
        // The clipboard waits on the same screenshot; settle it first, so its rejection is never unhandled.
        await copying;

        throw error;
    }

    const name = captureFileName(title, at, 'png');
    const files = deps.bridge()?.captureFiles;
    let path: string | null = null;
    let saveFailed = false;

    try {
        if (files) {
            path = await writeCaptureFile(files, name, 'image/png', bytes);
        } else {
            await deps.saveBlob(pngBlob(bytes), name, 'image/png');
        }
    } catch (error) {
        console.warn('[capture] the screenshot was not saved', error);
        saveFailed = true;
    }

    return { path, copied: await copying, saveFailed };
}

/*
 * The last capture written, so "Save as" in its notice can write another copy without reading the file
 * back. One slot: the next capture takes its place, so at most one clip is held after it was saved.
 */
let lastWritten: { path: string; bytes: Uint8Array; mime: string } | null = null;

export function rememberWritten(path: string, bytes: Uint8Array, mime: string): void {
    lastWritten = { path, bytes, mime };
}

export function forgetWritten(): void {
    lastWritten = null;
}

/* The bytes of a capture written last, when it is the one asked for. */
export function writtenBytes(path: string): { bytes: Uint8Array; mime: string } | null {
    return lastWritten !== null && lastWritten.path === path ? { bytes: lastWritten.bytes, mime: lastWritten.mime } : null;
}

/* A screenshot that was neither copied nor saved, so its notice says it failed instead of where it went. */
export class ScreenshotNotKept extends Error {
    constructor() {
        super('screenshot-not-kept');
    }
}

/*
 * Where a screenshot goes, for the controls: `keepScreenshot`, told not to copy when a person turned that off.
 * A desktop that wrote no path (no `captureFiles`) saved it the old way, so its notice names the file.
 */
export function captureOutput(deps: ScreenshotDeps = browserDeps, now: () => Date = () => new Date()): CaptureOutput {
    const output: CaptureOutput = {
        async saveScreenshot(png, label, copy) {
            const at = now();
            const kept = await keepScreenshot(Promise.resolve(png), label, at, copy ? deps : { ...deps, copyImage: null });

            if (kept.saveFailed && !kept.copied) {
                throw new ScreenshotNotKept();
            }

            const path = kept.path ?? captureFileName(label, at, 'png');

            if (kept.path !== null || kept.saveFailed) {
                rememberWritten(path, png, 'image/png');
            }

            return { path, copied: kept.copied, ...(kept.saveFailed ? { saveFailed: true } : {}) };
        }
    };

    const saveFile = deps.bridge()?.saveFile;

    if (saveFile !== undefined) {
        output.saveAs = async (saved) => {
            const written = writtenBytes(saved.path);

            if (written === null) {
                throw new Error('capture-not-held');
            }

            await saveFile(saved.path.split(/[/\\]/).at(-1) ?? saved.path, written.bytes, written.mime);
        };
    }

    return output;
}
