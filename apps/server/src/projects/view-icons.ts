import { createHash } from 'node:crypto';
import { lstat, lutimes, mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { isNotFound } from '@adecore/utils/errors';
import { writeAtomic } from '@adecore/utils/fs';
import { UNKNOWN_KIND, ViewImageSchema, viewImageOf, type ProjectView, type ViewImage, type ViewImageVariant } from '@ruimte/contracts';
import { ProjectError } from './project-error.ts';
import { ICON_EXTENSION_BY_MIME, privateDirOf } from './project-files.ts';
import { ICON_MAX_BYTES, readImage, sniffIconMime } from './project-identity.ts';

/*
 * A view's image is a file named by its own digest, under `.ruimte/view-icons/` for a shared view and under
 * `.ruimte/private/view-icons/` for a private one, so a private logo never sits in git and two views with the
 * same bytes share one file. The document names the file, never the other way round: a file a person drops in
 * the folder by hand is not picked up, since no view names its digest.
 */
export const VIEW_ICONS_DIR = 'view-icons';

// An image a write let go of stays this long, so an undo still finds it, also after another client opened and closed the project.
export const VIEW_ICON_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export type ViewIconSide = 'shared' | 'private';

const FILE_PATTERN = /^([0-9a-f]{64})\.([a-z0-9]{1,8})$/;

export function viewIconsDirOf(documentPath: string, side: ViewIconSide): string {
    return join(side === 'shared' ? dirname(documentPath) : privateDirOf(documentPath), VIEW_ICONS_DIR);
}

export function viewIconFileOf(variant: ViewImageVariant): string {
    return `${variant.digest}.${variant.ext}`;
}

export function viewIconPathOf(documentPath: string, side: ViewIconSide, variant: ViewImageVariant): string {
    return join(viewIconsDirOf(documentPath, side), viewIconFileOf(variant));
}

export function variantsOf(image: ViewImage | null): ViewImageVariant[] {
    return image === null ? [] : image.dark === undefined ? [image.light] : [image.light, image.dark];
}

export function sideOf(viewId: string, shared: readonly string[]): ViewIconSide {
    return shared.includes(viewId) ? 'shared' : 'private';
}

/*
 * The image a view keeps on disk, also one of a kind this version cannot read: a newer Ruimte may give such a view
 * an image, and its file must not be swept while the view still names it.
 */
export function storedImageOf(view: ProjectView): ViewImage | null {
    if (view.kind === UNKNOWN_KIND) {
        const parsed = ViewImageSchema.safeParse(view.raw.iconImage);
        return parsed.success ? parsed.data : null;
    }
    return viewImageOf(view);
}

/* Every image file the views name, as `<side>:<file>`, so a write can tell which ones it adds and which it lets go of. */
export function viewIconKeys(views: readonly ProjectView[], shared: readonly string[]): Set<string> {
    const keys = new Set<string>();
    for (const view of views) {
        for (const variant of variantsOf(storedImageOf(view))) {
            keys.add(keyOf(sideOf(view.id, shared), variant));
        }
    }
    return keys;
}

function keyOf(side: ViewIconSide, variant: ViewImageVariant): string {
    return `${side}:${viewIconFileOf(variant)}`;
}

function parseKey(key: string): { side: ViewIconSide; variant: ViewImageVariant } | null {
    const [side, file] = key.split(':') as [ViewIconSide, string];
    const match = FILE_PATTERN.exec(file);
    return match ? { side, variant: { digest: match[1]!, ext: match[2]! } } : null;
}

function otherSide(side: ViewIconSide): ViewIconSide {
    return side === 'shared' ? 'private' : 'shared';
}

export function digestOf(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
}

export interface DecodedViewIcon {
    bytes: Uint8Array;
    mime: string;
    variant: ViewImageVariant;
}

// The longest base64 text a file of the cap may be, so an upload is refused before a single byte is allocated for it.
const BASE64_MAX_LENGTH = Math.ceil(ICON_MAX_BYTES / 3) * 4;

/* The bytes of an upload, what they are by their own signature, and the name the machine gives them; never what the client called them. */
export function decodeViewIcon(base64: string): DecodedViewIcon {
    if (base64.length > BASE64_MAX_LENGTH) {
        throw new ProjectError('bad-icon', 'That image is larger than 256 KB');
    }
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
        throw new ProjectError('bad-icon', 'That image is not base64');
    }
    const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
    if (bytes.length === 0 || bytes.length > ICON_MAX_BYTES) {
        throw new ProjectError('bad-icon', 'That image is empty or larger than 256 KB');
    }
    const mime = sniffIconMime(bytes);
    const ext = mime === null ? undefined : ICON_EXTENSION_BY_MIME[mime];
    if (mime === null || ext === undefined) {
        throw new ProjectError('bad-icon', 'That file is not a PNG, JPEG, GIF, WebP, HEIC, HEIF or SVG image');
    }
    return { bytes, mime, variant: { digest: digestOf(bytes), ext } };
}

/*
 * The file of one variant on one side, only while its bytes are what the document names: in the project folder after
 * the jail, within the cap, of a format this machine writes under the extension it gives that format, and hashing to
 * the digest. A file replaced outside Ruimte, or a symlink out of the folder, is no image at all.
 */
export async function readViewIcon(documentPath: string, side: ViewIconSide, variant: ViewImageVariant): Promise<{ bytes: Uint8Array; mime: string } | null> {
    const folder = dirname(dirname(documentPath));
    const read = await readImage(folder, relative(folder, viewIconPathOf(documentPath, side, variant)));
    if (read === null || ICON_EXTENSION_BY_MIME[read.mime] !== variant.ext || digestOf(read.bytes) !== variant.digest) {
        return null;
    }
    return { bytes: read.bytes, mime: read.mime };
}

/* Writes the file of an upload whole before any document names it. A file under that name is kept only when its bytes really are these. */
export async function writeViewIcon(documentPath: string, side: ViewIconSide, decoded: DecodedViewIcon): Promise<void> {
    if ((await readViewIcon(documentPath, side, decoded.variant)) !== null) {
        return;
    }
    const path = viewIconPathOf(documentPath, side, decoded.variant);
    await mkdir(dirname(path), { recursive: true });
    await writeAtomic(path, decoded.bytes, 0o644, { durable: true });
}

/* What `GET /projects/<id>/views/<viewId>/icon` and `bytes.read` serve: the variant of the theme, else the light one, and only under the digest asked for. */
export async function servedViewIcon(
    documentPath: string,
    image: ViewImage,
    side: ViewIconSide,
    theme: 'light' | 'dark',
    version: string
): Promise<{ bytes: Uint8Array; mime: string } | null> {
    const variant = theme === 'dark' && image.dark !== undefined ? image.dark : image.light;
    if (variant.digest !== version) {
        return null;
    }
    return readViewIcon(documentPath, side, variant);
}

/*
 * Before a write of this daemon: every file the new document names on a side it did not name there before is put
 * there, copied from the other side when it is only there. Runs only for a local action (a save, a verb), never for
 * an open or an outside edit, so a private file reaches the shared folder only when a person here shared its view.
 * A copy is idempotent by its name, so a crash before the write leaves at most a file the sweep takes later.
 */
export async function placeViewIcons(documentPath: string, before: ReadonlySet<string>, after: ReadonlySet<string>): Promise<void> {
    for (const key of after) {
        const parsed = before.has(key) ? null : parseKey(key);
        if (parsed === null || (await readViewIcon(documentPath, parsed.side, parsed.variant)) !== null) {
            continue;
        }
        const source = await readViewIcon(documentPath, otherSide(parsed.side), parsed.variant);
        if (source !== null) {
            await writeViewIcon(documentPath, parsed.side, { ...source, variant: parsed.variant });
        }
    }
}

/*
 * After a write of this daemon: a file a side no longer names goes at once when it moved to the other side, so a
 * logo made private leaves git; any other is stamped now, so the sweep keeps it for an undo for the retention.
 */
export async function letGoViewIcons(documentPath: string, before: ReadonlySet<string>, after: ReadonlySet<string>, now: number): Promise<void> {
    for (const key of before) {
        const parsed = after.has(key) ? null : parseKey(key);
        if (parsed === null) {
            continue;
        }
        const path = viewIconPathOf(documentPath, parsed.side, parsed.variant);
        const moved =
            after.has(keyOf(otherSide(parsed.side), parsed.variant)) && (await readViewIcon(documentPath, otherSide(parsed.side), parsed.variant)) !== null;
        if (moved) {
            await rm(path, { force: true });
        } else {
            await stampNow(path, now);
        }
    }
}

async function stampNow(path: string, now: number): Promise<void> {
    try {
        // `lutimes`, so a symlink put there stamps itself and never the file it points at.
        await lutimes(path, new Date(now), new Date(now));
    } catch (e) {
        if (!isNotFound(e)) {
            throw e;
        }
    }
}

/*
 * At open and close: removes the files in the two folders Ruimte keeps that no view names on that side, a view a
 * client keeps in its trash included since it is still in the document, once they are older than the retention.
 * Nothing else in either folder is touched.
 */
export async function sweepViewIcons(documentPath: string, views: readonly ProjectView[], shared: readonly string[], now: number): Promise<void> {
    const keys = viewIconKeys(views, shared);
    for (const side of ['shared', 'private'] as const) {
        const dir = viewIconsDirOf(documentPath, side);
        let names: string[];
        try {
            names = await readdir(dir);
        } catch (e) {
            if (isNotFound(e)) {
                continue;
            }
            throw e;
        }
        for (const name of names) {
            const match = FILE_PATTERN.exec(name);
            if (match === null || keys.has(`${side}:${name}`)) {
                continue;
            }
            const info = await lstat(join(dir, name)).catch(() => null);
            if (info !== null && !info.isDirectory() && info.mtimeMs <= now - VIEW_ICON_RETENTION_MS) {
                await rm(join(dir, name), { force: true });
            }
        }
    }
}
