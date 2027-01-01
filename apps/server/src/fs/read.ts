import { lstat, stat } from 'node:fs/promises';
import { basename, isAbsolute, resolve } from 'node:path';
import { CodedError } from '@adecore/agents';
import {
    FS_READ_MAX_TEXT_BYTES,
    isAudioMime,
    isImageMime,
    isModelMime,
    isPdfMime,
    isVideoMime,
    type FsReadContent,
    type FsReadResult
} from '@ruimte/contracts';
import { languageOf } from '../disk/language-of.ts';
import { looksLikeSvg, sniffMime } from '../disk/sniff.ts';

type ReadErrorCode = 'not-found' | 'not-a-file' | 'bad-path';

export class ReadError extends CodedError<ReadErrorCode> {}

// The sniff only ever looks at the head of a file; a megabyte of prose says nothing more than its first page.
export const SNIFF_BYTES = 8 * 1024;

// Past this share of control characters the bytes are not text, whatever they decode to.
const CONTROL_RATIO = 0.1;

/* Tab, newline, carriage return and form feed belong in text; escape does too, since a log full of ANSI is still readable. */
function isTextControl(byte: number): boolean {
    return byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x1b;
}

/*
 * Whether the head of a file reads as text. A NUL settles it (that is what UTF-16 and every
 * executable carry), and so does a head that will not decode as UTF-8; a burst of other control
 * bytes is the last tell for the formats that pass both. A head cut off at the sniff length can
 * split a multi-byte character in half, which a streaming decode keeps for later instead of refusing.
 */
export function looksBinary(bytes: Uint8Array, truncated = false): boolean {
    if (bytes.length === 0) {
        return false;
    }
    let control = 0;
    for (const byte of bytes) {
        if (byte === 0) {
            return true;
        }
        if (byte < 0x20 && !isTextControl(byte)) {
            control++;
        }
    }
    if (control / bytes.length > CONTROL_RATIO) {
        return true;
    }
    try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: truncated });
        return false;
    } catch {
        return true;
    }
}

// The device and inode say which file was looked at, so a write can tell that file from one swapped in under its name.
interface FileStat {
    path: string;
    size: number;
    mtime: number;
    dev: number;
    ino: number;

    /* The later of its content's and its inode's last change, in milliseconds. */
    touched: number;

    /* Differs once the file is another one or was changed; the inode's own change time is in it, which no tool sets back. */
    version: string;
}

/* The version of a file in the stat of it, so a stat of the open handle names the same version as one of its path. */
export function versionOfStats(stats: { dev: number; ino: number; size: number; mtimeMs: number; ctimeMs: number }): string {
    return `${stats.dev}-${stats.ino}-${stats.size}-${stats.mtimeMs}-${stats.ctimeMs}`;
}

// Wider than the grain of any clock a volume keeps (two seconds on FAT), as git treats a file changed as late as its index.
const SETTLED_AFTER_MS = 2000;

/* The version a later read may name, or none while a second change could still land on the same clock tick. */
function settledVersion(file: FileStat, now: number): string | undefined {
    return now - file.touched >= SETTLED_AFTER_MS ? file.version : undefined;
}

/*
 * The path a read may touch, absolute the way `fs.list` answers one. A link to a file reads as that
 * file under the link's own name; where it leads is judged by `MachineHome`, which every file request
 * passes first. A write never goes through a link.
 */
async function statFile(path: string): Promise<FileStat> {
    if (path.includes('\0') || !isAbsolute(path)) {
        throw new ReadError('bad-path', 'A file is read by its absolute path');
    }
    const resolved = resolve(path);
    const entry = await lstat(resolved).catch(() => null);
    const stats = entry?.isSymbolicLink() === true ? await stat(resolved).catch(() => null) : entry;
    if (!stats) {
        throw new ReadError('not-found', entry ? 'That link leads to nothing' : 'That file is not there');
    }
    if (!stats.isFile()) {
        throw new ReadError('not-a-file', 'That path is not a file');
    }
    return {
        path: resolved,
        size: stats.size,
        mtime: Math.round(stats.mtimeMs),
        dev: stats.dev,
        ino: stats.ino,
        touched: Math.max(stats.mtimeMs, stats.ctimeMs),
        version: versionOfStats(stats)
    };
}

/* The size and version of the file a path leads to now, the version as a read names it, whether or not it settled. */
export async function fileVersion(path: string): Promise<{ size: number; version: string }> {
    const { size, version } = await statFile(path);

    return { size, version };
}

export const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

function startsWithBom(head: Uint8Array): boolean {
    return UTF8_BOM.every((byte, index) => head[index] === byte);
}

async function inspectFile(file: FileStat): Promise<{ file: FileStat; mime: string | null; bom: boolean }> {
    const head = new Uint8Array(await Bun.file(file.path).slice(0, SNIFF_BYTES).arrayBuffer());
    const bom = startsWithBom(head);
    const magic = sniffMime(head, file.size);
    if (magic) {
        return { file, mime: magic, bom };
    }
    if (looksBinary(head, head.length === SNIFF_BYTES)) {
        return { file, mime: 'application/octet-stream', bom };
    }
    return { file, mime: looksLikeSvg(head) ? 'image/svg+xml' : null, bom };
}

/*
 * What the head of a file says it is, before anything decides to read the rest of it. A null mime is
 * text. `bom` is whether it opens with a UTF-8 byte order mark, which decoding drops and a save puts back.
 */
export async function inspect(path: string): Promise<{ file: FileStat; mime: string | null; bom: boolean }> {
    return inspectFile(await statFile(path));
}

/* The whole file as text, or null when a byte past the head is not UTF-8 after all; text with
   replacement characters in it would be saved over the original. */
export function decodeWhole(bytes: Uint8Array): string | null {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return null;
    }
}

/* Whether the head of a file reads as text by the rules of `readFile`, where an SVG is an image and no text. */
export function headReadsAsText(head: Uint8Array, size: number): boolean {
    return !sniffMime(head, size) && !looksBinary(head, head.length === SNIFF_BYTES) && !looksLikeSvg(head);
}

/* A whole file as text by the rules of `readFile`, or null for one that is no text. */
export function textOfBytes(bytes: Uint8Array): string | null {
    return headReadsAsText(bytes.subarray(0, SNIFF_BYTES), bytes.length) ? decodeWhole(bytes) : null;
}

/*
 * One file for the viewer. Text comes back decoded, an image or another known format comes back as
 * its mime alone (the bytes travel over `GET /fs/file`), and a text file past the cap comes back as
 * its size and mtime, so the client fetches the bytes over that route instead of one frame on the socket.
 * A read for a client (`asked`) carries the file's version once it has settled, and one that names the
 * version the file still has is answered `unchanged` before any of it is read.
 */
export function readFile(path: string, asked?: { known?: undefined; now: number }): Promise<FsReadContent>;
export function readFile(path: string, asked: { known?: string; now: number }): Promise<FsReadResult>;
export async function readFile(path: string, asked?: { known?: string; now: number }): Promise<FsReadResult> {
    const found = await statFile(path);

    if (asked?.known !== undefined && asked.known === found.version) {
        return { kind: 'unchanged', size: found.size, mtime: found.mtime };
    }

    const { file, mime } = await inspectFile(found);
    const version = asked === undefined ? undefined : settledVersion(file, asked.now);
    const stat = { size: file.size, mtime: file.mtime, ...(version === undefined ? {} : { version }) };

    if (mime) {
        return { kind: 'binary', mime, ...stat };
    }
    if (file.size > FS_READ_MAX_TEXT_BYTES) {
        return { kind: 'too-large', ...stat };
    }
    const text = decodeWhole(await Bun.file(file.path).bytes());
    if (text === null) {
        return { kind: 'binary', mime: 'application/octet-stream', ...stat };
    }
    return { kind: 'text', text, encoding: 'utf-8', ...stat, language: languageOf(basename(file.path)) };
}

// Whatever its name says, so an HTML file the route serves never runs in the origin of the page that asked.
export const SERVED_TEXT_MIME = 'text/plain; charset=utf-8';

/* The same file as bytes, for the file route and `bytes.read`: an image, video, sound, a PDF, a model or text. Null for any other binary. */
export async function readServedFile(path: string): Promise<{ mime: string; size: number; bytes: Blob } | null> {
    const { file, mime } = await inspect(path);
    if (mime !== null && !(isImageMime(mime) || isVideoMime(mime) || isAudioMime(mime) || isPdfMime(mime) || isModelMime(mime))) {
        return null;
    }
    return { mime: mime ?? SERVED_TEXT_MIME, size: file.size, bytes: Bun.file(file.path) };
}
