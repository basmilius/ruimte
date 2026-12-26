import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, resolve, sep } from 'node:path';
import { isBelow } from '@adecore/utils/path';
import { PROJECT_DIR, clipText } from '@ruimte/contracts';
import { looksLikeSvg, sniffMime } from '../disk/sniff.ts';

// A logo is a few kilobytes; anything past this is a photo that happens to be called icon.png.
export const ICON_MAX_BYTES = 256 * 1024;

// `.idea/.name` holds one line. A file that is bigger is not that file.
const NAME_MAX_BYTES = 4 * 1024;
const NAME_MAX_CHARS = 64;

// A folder is not re-read on every list; an icon dropped in by hand shows up within this window.
const DERIVE_TTL_MS = 5 * 60 * 1000;

// Only the `index.html` at the root is scanned, and only this far in: the head is at the top.
const HTML_SCAN_BYTES = 16 * 1024;

const IDEA_NAME_FILE = '.idea/.name';

/*
 * Where a project may declare its icon, best first. Ours comes before the editors' because it is
 * the one a person sets from inside the app; the favicons are last because they are a guess.
 */
const ICON_CANDIDATES = [
    `${PROJECT_DIR}/icon.svg`,
    `${PROJECT_DIR}/icon.png`,
    `${PROJECT_DIR}/icon.jpg`,
    `${PROJECT_DIR}/icon.jpeg`,
    `${PROJECT_DIR}/icon.gif`,
    `${PROJECT_DIR}/icon.webp`,
    `${PROJECT_DIR}/icon.heic`,
    `${PROJECT_DIR}/icon.heif`,
    '.idea/icon.svg',
    '.idea/icon.png',
    '.vscode/icon.svg',
    '.vscode/icon.png',
    'favicon.svg',
    'favicon.ico',
    'favicon.png',
    'public/favicon.svg',
    'public/favicon.ico',
    'public/favicon.png',
    'public/icon.svg',
    'public/icon.png',
    'app/favicon.ico',
    'app/icon.svg',
    'app/icon.png',
    'src/favicon.svg',
    'src/favicon.ico',
    'src/app/favicon.ico',
    'src/app/icon.svg',
    'src/app/icon.png',
    'assets/icon.svg',
    'assets/icon.png',
    'assets/logo.svg',
    'assets/logo.png'
] as const;

const HTML_CANDIDATE = 'index.html';

const ICON_INPUTS: ReadonlySet<string> = new Set([...ICON_CANDIDATES, ...ICON_CANDIDATES.map(darkVariantOf), HTML_CANDIDATE]);

/*
 * Whether a file, by its path in the project folder with `/` between the parts, is one an icon is derived from.
 * A favicon `index.html` names elsewhere is not among them, so a change there shows once the cache lets go of it.
 */
export function isIconInput(path: string): boolean {
    return ICON_INPUTS.has(path);
}

/* The folders under the project folder that hold an icon input, besides the folder itself, each after its parent. */
export const ICON_INPUT_FOLDERS: readonly string[] = [
    ...new Set(ICON_CANDIDATES.filter((candidate) => candidate.includes('/')).map((candidate) => candidate.slice(0, candidate.lastIndexOf('/'))))
];

export interface DerivedIcon {
    // Relative to the folder, so it reads as "from .idea/icon.svg" without leaking the path.
    from: string;
    mime: string;
    // Changes whenever the bytes do, so the URL is safe to cache forever.
    version: string;
    lightPath: string;
    // `<name>_dark.<ext>` next to the file, for the dark theme.
    darkPath: string | null;
    darkMime: string | null;
}

interface DerivedIdentity {
    icon: DerivedIcon | null;
    // The folder itself could not be read (unmounted, no permission); nothing was ruled out.
    unresolved: boolean;
}

const EMPTY: DerivedIdentity = { icon: null, unresolved: false };

const ICON_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/heic', 'image/heif']);

/*
 * What a folder may declare as its icon. An .ico is taken here on its four-byte signature alone,
 * looser than the general sniff, since the folder pointed at this file by name.
 */
export function sniffIconMime(bytes: Uint8Array): string | null {
    // An .ico with image type 1; type 2 is a cursor, which is not an icon we want to serve.
    if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
        return 'image/vnd.microsoft.icon';
    }
    const mime = sniffMime(bytes) ?? (looksLikeSvg(bytes) ? 'image/svg+xml' : null);
    return mime !== null && ICON_MIMES.has(mime) ? mime : null;
}

interface StampedFile {
    path: string;
    size: number;
    mtimeMs: number;
}

export interface ImageFile extends StampedFile {
    mime: string;
    // What was read and sniffed, so a caller that checks the bytes serves those and not a file swapped in since.
    bytes: Uint8Array;
}

/*
 * Resolves a candidate to a real file inside the folder. A symlink that points out of the folder
 * is refused after `realpath`, so a repository cannot hand the daemon someone's private key.
 */
async function jailedFile(folder: string, candidate: string): Promise<StampedFile | null> {
    if (candidate.includes('\0') || isAbsolute(candidate)) {
        return null;
    }
    const path = resolve(folder, candidate);
    if (!isBelow(folder, path)) {
        return null;
    }
    try {
        const real = await realpath(path);
        if (!isBelow(await realpath(folder), real)) {
            return null;
        }
        const info = await stat(real);
        return info.isFile() ? { path: real, size: info.size, mtimeMs: info.mtimeMs } : null;
    } catch {
        return null;
    }
}

/* An icon file inside the folder, after the jail, the size cap and the sniff; null for anything else. */
export async function readImage(folder: string, candidate: string): Promise<ImageFile | null> {
    const file = await jailedFile(folder, candidate);
    if (!file || file.size === 0 || file.size > ICON_MAX_BYTES) {
        return null;
    }
    let bytes: Uint8Array;
    try {
        bytes = await readFile(file.path);
    } catch {
        return null;
    }
    const mime = sniffIconMime(bytes);
    if (!mime) {
        return null;
    }
    // The cap is checked again on what was read: the file may have grown since the stat.
    if (bytes.length === 0 || bytes.length > ICON_MAX_BYTES) {
        return null;
    }
    return { path: file.path, mime, size: file.size, mtimeMs: file.mtimeMs, bytes };
}

function darkVariantOf(candidate: string): string {
    const ext = extname(candidate);
    return `${candidate.slice(0, candidate.length - ext.length)}_dark${ext}`;
}

function versionOf(light: StampedFile, dark: StampedFile | null): string {
    const stamp = (file: StampedFile): string => `${Math.round(file.mtimeMs)}-${file.size}`;
    return dark ? `${stamp(light)}.${stamp(dark)}` : stamp(light);
}

async function toDerived(folder: string, candidate: string, light: ImageFile): Promise<DerivedIcon> {
    const dark = await readImage(folder, darkVariantOf(candidate));
    return {
        from: candidate,
        mime: light.mime,
        version: versionOf(light, dark),
        lightPath: light.path,
        darkPath: dark?.path ?? null,
        darkMime: dark?.mime ?? null
    };
}

/*
 * The file to serve for a derived icon, held against the folder again: the cache is minutes old,
 * and a symlink swapped in since must not reach a file outside it.
 */
export async function servedIcon(folder: string, icon: DerivedIcon, theme: 'light' | 'dark'): Promise<{ path: string; mime: string } | null> {
    const file = await readImage(folder, theme === 'dark' && icon.darkPath !== null ? darkVariantOf(icon.from) : icon.from);
    return file === null ? null : { path: file.path, mime: file.mime };
}

export function faviconHref(html: string): string | null {
    for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
        const rel = tag
            .match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^"'>\s]+))/i)
            ?.slice(1)
            .join('')
            .toLowerCase();
        if (!rel || !/(^|\s)(icon|shortcut)(\s|$)/.test(rel.replace(/-/g, ' '))) {
            continue;
        }
        const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
        if (href && !href.startsWith('data:') && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//')) {
            return href;
        }
    }
    return null;
}

async function iconFromHtml(folder: string): Promise<DerivedIcon | null> {
    const file = await jailedFile(folder, HTML_CANDIDATE);
    if (!file || file.size === 0) {
        return null;
    }
    let html: string;
    try {
        html = (await readFile(file.path)).subarray(0, HTML_SCAN_BYTES).toString('utf8');
    } catch {
        return null;
    }
    const href = faviconHref(html);
    if (!href) {
        return null;
    }
    const cleaned = href.split(/[?#]/)[0]!.replace(/^\/+/, '');
    if (cleaned === '') {
        return null;
    }
    // A Vite or CRA page names its favicon as the browser sees it; on disk that is under `public/`.
    for (const candidate of [`public/${cleaned}`, cleaned]) {
        const light = await readImage(folder, candidate);
        if (light) {
            return toDerived(folder, candidate, light);
        }
    }
    return null;
}

/*
 * The name `.idea/.name` declares, or null when the folder declares none. Asked once, when a
 * folder gets its first canvas; after that the name lives in `project.json` and this file is
 * never read again, so an editor renaming its own project never renames ours.
 */
export async function readIdeaName(folder: string): Promise<string | null> {
    const file = await jailedFile(folder, IDEA_NAME_FILE);
    if (!file || file.size === 0 || file.size > NAME_MAX_BYTES) {
        return null;
    }
    let text: string;
    try {
        text = await readFile(file.path, 'utf8');
    } catch {
        return null;
    }
    for (const line of text.split(/\r?\n/)) {
        // A name ends up in a window title and a menu row, so control characters go first.
        const cleaned = [...line]
            .filter((char) => char >= ' ' && char !== '\u007f')
            .join('')
            .trim();
        if (cleaned !== '') {
            return clipText(cleaned, NAME_MAX_CHARS);
        }
    }
    return null;
}

/*
 * What a folder says about itself: an icon file, if it has one. Nothing is written back and
 * nothing is remembered on disk, so a folder stays the source of truth for its icon.
 */
export async function deriveIdentity(folder: string): Promise<DerivedIdentity> {
    try {
        if (!(await stat(folder)).isDirectory()) {
            return EMPTY;
        }
    } catch {
        // The folder could not be read at all; that is not the same as "declares nothing".
        return { icon: null, unresolved: true };
    }
    for (const candidate of ICON_CANDIDATES) {
        const light = await readImage(folder, candidate);
        if (light) {
            return { icon: await toDerived(folder, candidate, light), unresolved: false };
        }
    }
    return { icon: await iconFromHtml(folder), unresolved: false };
}

/* Keeps a folder's answer for a few minutes; a folder that could not be read is asked again. */
export class IdentityCache {
    private readonly entries = new Map<string, { at: number; identity: DerivedIdentity }>();
    // Bumped by `invalidate`, so an answer derived before the folder changed is not kept after it.
    private readonly generations = new Map<string, number>();
    private readonly ttlMs: number;
    private readonly now: () => number;

    constructor(ttlMs: number = DERIVE_TTL_MS, now: () => number = Date.now) {
        this.ttlMs = ttlMs;
        this.now = now;
    }

    async resolve(folder: string): Promise<DerivedIdentity> {
        const key = normalizeKey(folder);
        const cached = this.entries.get(key);
        if (cached && this.now() - cached.at < this.ttlMs) {
            return cached.identity;
        }
        const generation = this.generations.get(key) ?? 0;
        const identity = await deriveIdentity(folder);
        if (!identity.unresolved && (this.generations.get(key) ?? 0) === generation) {
            this.entries.set(key, { at: this.now(), identity });
        }
        return identity;
    }

    invalidate(folder: string): void {
        const key = normalizeKey(folder);
        this.entries.delete(key);
        this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
    }
}

function normalizeKey(folder: string): string {
    const path = resolve(folder);
    return path.length > 1 && path.endsWith(sep) ? path.slice(0, -1) : path;
}
