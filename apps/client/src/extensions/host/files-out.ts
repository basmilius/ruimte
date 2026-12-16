import { EXTENSION_PICK_MAX_BYTES, fileExtensionsProblem, isCopyContent } from '@ruimte/contracts';
import { desktop } from '@/desktop/bridge';
import { downloadBlob } from '@/download';
import { Refused } from '@/extensions/host/refused';

// How long after the window has its focus back a choice may still arrive: some pages fire `change` after `focus`.
const PICKER_CHANGE_GRACE_MS = 1000;

export interface SavedFile {
    name: string;
    finished: boolean;
}

export interface PickedFile {
    name: string;
    bytes: Uint8Array;
}

export interface CopyContent {
    text?: string;
    html?: string;
    png?: Uint8Array;
}

function bytesOf(content: Uint8Array | string): Uint8Array {
    return typeof content === 'string' ? new TextEncoder().encode(content) : content;
}

// The app answers the path the person chose, on the computer of the window, which may use either slash.
function fileNameOf(path: string): string {
    return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

function assertSave(options: { name: string; data: Uint8Array | string; mime: string }): void {
    if (typeof options?.name !== 'string' || options.name === '' || typeof options.mime !== 'string') {
        throw new TypeError('host.saveFile takes a name and a mime');
    }

    if (typeof options.data !== 'string' && !(options.data instanceof Uint8Array)) {
        throw new TypeError('host.saveFile takes data as a string or a Uint8Array');
    }
}

/*
 * The app's save dialog, or the browser's download in a page without the app. The person picks the place, so a write
 * outside the project needs no permission of its own, and it lands on the computer of the window, never the machine.
 */
export async function saveFile(options: { name: string; data: Uint8Array | string; mime: string }): Promise<SavedFile | null> {
    assertSave(options);

    const bytes = bytesOf(options.data);
    const save = desktop()?.saveFile;

    if (save !== undefined) {
        const path = await save(options.name, bytes, options.mime);

        return path === null ? null : { name: fileNameOf(path), finished: true };
    }

    // A browser says nothing of where a download went or whether it finished, so the name is the one suggested.
    downloadBlob(new Blob([bytes as BlobPart], { type: options.mime }), options.name);

    return { name: options.name, finished: false };
}

/*
 * A file the person picks, read in the page. Its path is on the computer of the window, which may not be the machine,
 * so the extension gets the bytes and the name alone.
 */
export function pickFile(options?: { extensions?: string[]; maxBytes?: number }): Promise<PickedFile | null> {
    const maxBytes = options?.maxBytes ?? EXTENSION_PICK_MAX_BYTES;

    if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
        throw new TypeError('host.pickFile takes maxBytes as a whole number above 0');
    }

    const input = document.createElement('input');

    input.type = 'file';

    if (options?.extensions !== undefined) {
        const problem = fileExtensionsProblem('host.pickFile', options.extensions);

        if (problem !== null) {
            throw new TypeError(problem);
        }

        input.accept = options.extensions.map((extension) => `.${extension}`).join(',');
    }

    // Without a click or key press just before, the page opens no picker and says nothing, so the call would never settle.
    if (typeof navigator !== 'undefined' && navigator.userActivation?.isActive === false) {
        return Promise.reject(new Refused('refused', 'A file picker opens only right after a person clicks or presses a key'));
    }

    return new Promise((resolve, reject) => {
        let chose = false;
        // A picker closed without a choice fires `cancel` where the page has it, and the window gets its focus back in any page.
        const closed = (): void => {
            window.setTimeout(() => {
                if (!chose) {
                    resolve(null);
                }
            }, PICKER_CHANGE_GRACE_MS);
        };

        window.addEventListener('focus', closed, { once: true });
        input.addEventListener('cancel', () => resolve(null));
        input.addEventListener('change', () => {
            const file = input.files?.[0];

            chose = true;
            window.removeEventListener('focus', closed);

            if (file === undefined) {
                resolve(null);

                return;
            }

            if (file.size > maxBytes) {
                reject(new Refused('limit', `${file.name} has ${file.size} bytes, over the ${maxBytes} this call takes`));

                return;
            }

            file.arrayBuffer().then((buffer) => resolve({ name: file.name, bytes: new Uint8Array(buffer) }), reject);
        });
        input.click();
    });
}

function clipboardParts(content: CopyContent): Record<string, Blob> {
    if (!isCopyContent(content)) {
        throw new TypeError('host.copy takes a string, or text, html or png');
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

    return parts;
}

/* Puts text on the clipboard, or several kinds as one item. */
export async function copy(content: string | CopyContent): Promise<void> {
    const parts = typeof content === 'string' ? null : clipboardParts(content);
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;

    if (clipboard === undefined || (parts !== null && typeof ClipboardItem === 'undefined')) {
        throw new Refused('unsupported', 'This window has no clipboard to copy to');
    }

    try {
        await (parts === null ? clipboard.writeText(content as string) : clipboard.write([new ClipboardItem(parts)]));
    } catch (e) {
        throw new Refused('refused', `The clipboard refused it: ${e instanceof Error ? e.message : String(e)}`);
    }
}
