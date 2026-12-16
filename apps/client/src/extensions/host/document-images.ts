import { extensionProjectPath, sniffImageMime } from '@ruimte/contracts';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import type { Transport } from '@/transport';
import { decodeBase64 } from '@/transport-api/piece';

// Images a browser draws whose bytes say too little: SVG is text, and these have no signature `sniffImageMime` knows.
const IMAGE_MIMES_BY_END: Readonly<Record<string, string>> = {
    svg: 'image/svg+xml',
    avif: 'image/avif',
    bmp: 'image/bmp',
    ico: 'image/x-icon'
};

/*
 * An absolute path with its `.` and `..` folded in, as a document's `../logo.png` beside it names it, which the check of
 * the project folder refuses unfolded. Null for one that climbs above its root.
 */
function withoutDotSegments(path: string): string | null {
    const separator = path.includes('\\') && !path.includes('/') ? '\\' : '/';
    const [root = '', ...parts] = path.split(/[\\/]/);
    const kept: string[] = [];

    for (const part of parts) {
        if (part === '..') {
            if (kept.pop() === undefined) {
                return null;
            }
        } else if (part !== '.') {
            kept.push(part);
        }
    }

    return [root, ...kept].join(separator);
}

/*
 * An image of a rendered document, read on the machine and in the project the render began in. It goes through
 * `extension.fileRead`, as `files.readBytes` does, so the machine holds the read to the extension's `files.read`, to the
 * project folder past any symlink, and to the machine's own state, in the same step that reads the bytes.
 */
export function projectImageReader(
    link: Pick<Transport, 'request' | 'connection'>,
    extension: { id: string; projectId: string; folder: string }
): (path: string) => Promise<Blob> {
    return async (path) => {
        const resolved = withoutDotSegments(path);
        const full = resolved === null ? null : extensionProjectPath(extension.folder, resolved);

        if (full === null) {
            throw new Refused('outside-project', `The image ${path} is outside the project folder`);
        }

        const read = await extensionRequest(link, 'extension.fileRead', { id: extension.id, projectId: extension.projectId, path: full, as: 'bytes' });
        const bytes = read.kind === 'bytes' ? decodeBase64(read.data) : new TextEncoder().encode(read.text);
        const end = /\.([a-z0-9]+)$/i.exec(full)?.[1]?.toLowerCase() ?? '';
        const mime = sniffImageMime(bytes) ?? IMAGE_MIMES_BY_END[end] ?? null;

        if (mime === null) {
            throw new Refused('unsupported', `${path} is no image`);
        }

        return new Blob([bytes], { type: mime });
    };
}
