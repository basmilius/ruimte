import { desktop } from '@/desktop/bridge';
import { downloadBlob } from '@/download';

export interface SavedFile {
    name: string;
    path?: string;
}

export interface PickedFile {
    name: string;
    bytes: Uint8Array;
}

export interface RichContent {
    text?: string;
    html?: string;
    png?: Uint8Array;
}

function bytesOf(content: Uint8Array | string): Uint8Array {
    return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

/*
 * The app's save dialog, or the browser's download in a page without the app. The person picks the place, so a write
 * outside the project needs no permission of its own, and it lands on the computer of the window, never the machine.
 */
export async function saveFile(options: { name: string; bytes: Uint8Array | string; mime: string }): Promise<SavedFile | null> {
    const bytes = bytesOf(options.bytes);
    const save = desktop()?.saveFile;

    if (save !== undefined) {
        const path = await save(options.name, bytes, options.mime);

        return path === null ? null : { name: options.name, path };
    }

    downloadBlob(new Blob([bytes as BlobPart], { type: options.mime }), options.name);

    return { name: options.name };
}

/*
 * A file the person picks, read in the page. Its path is on the computer of the window, which may not be the machine,
 * so the extension gets the bytes and the name alone.
 */
export function pickFile(options?: { extensions?: string[] }): Promise<PickedFile | null> {
    const input = document.createElement('input');

    input.type = 'file';

    if (options?.extensions !== undefined && options.extensions.length > 0) {
        input.accept = options.extensions.map((extension) => `.${extension.replace(/^\./, '')}`).join(',');
    }

    return new Promise((resolve, reject) => {
        input.addEventListener('cancel', () => resolve(null));
        input.addEventListener('change', () => {
            const file = input.files?.[0];

            if (file === undefined) {
                resolve(null);

                return;
            }

            file.arrayBuffer().then((buffer) => resolve({ name: file.name, bytes: new Uint8Array(buffer) }), reject);
        });
        input.click();
    });
}

/* Why the clipboard did not take it, or null once it did. */
export async function copyRich(content: RichContent): Promise<{ code: 'unavailable' | 'refused'; message: string } | null> {
    if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
        return { code: 'unavailable', message: 'This window has no clipboard to copy to' };
    }

    const parts: Record<string, Blob> = {};

    if (content.text !== undefined) {
        parts['text/plain'] = new Blob([content.text], { type: 'text/plain' });
    }

    if (content.html !== undefined) {
        parts['text/html'] = new Blob([content.html], { type: 'text/html' });
    }

    if (content.png !== undefined) {
        parts['image/png'] = new Blob([content.png as BlobPart], { type: 'image/png' });
    }

    if (Object.keys(parts).length === 0) {
        throw new TypeError('host.copyRich: give text, html or png');
    }

    try {
        await navigator.clipboard.write([new ClipboardItem(parts)]);

        return null;
    } catch (e) {
        return { code: 'refused', message: `The clipboard refused it: ${e instanceof Error ? e.message : String(e)}` };
    }
}
