import type { Artifact, ArtifactFile, ArtifactVersion } from '@ruimte/contracts';

function numbered(name: string, count: number): string {
    const dot = name.lastIndexOf('.');
    const stemEnd = dot > name.lastIndexOf('/') + 1 ? dot : name.length;

    return `${name.slice(0, stemEnd)} (${count})${name.slice(stemEnd)}`;
}

function safeSegment(segment: string): string {
    const safe = segment
        // oxlint-disable-next-line no-control-regex -- a control character in a name is one of the things this takes out.
        .replace(/[\u0000-\u001f\u007f:*?"<>|]+/g, '_')
        .replace(/[. ]+$/, '')
        // Windows takes these for a device, whatever extension follows.
        .replace(/^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i, '_$&');

    return safe === '' ? 'File' : safe;
}

/* A name as a path that stays in its folder wherever it is unpacked. One that leaves it is cut to its last part. */
function safePath(name: string): string {
    const segments = name.split(/[/\\]/);
    const inside = !/^[A-Za-z]:/.test(name) && segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');

    return (inside ? segments : segments.slice(-1)).map(safeSegment).join('/');
}

// macOS and Windows take two names that differ only in case, or in how an accent is written, for one.
function nameKey(path: string): string {
    return path.normalize('NFC').toLowerCase();
}

function foldersOf(path: string): string[] {
    const segments = path.split('/');

    return segments.slice(1).map((_, index) => segments.slice(0, index + 1).join('/'));
}

/*
 * Where each file of a version stands in a tree and a zip of it, which both know a file by its path. The
 * later of two that share a path gets a number, and so does a file that has the name of a folder. A file
 * whose name had to change never takes the name another one really has.
 */
export function distinctNames(files: readonly Pick<ArtifactFile, 'name'>[]): string[] {
    const paths = files.map((file) => safePath(file.name));
    const given = new Set(paths.map(nameKey));
    const unchanged = new Set(paths.filter((path, index) => path === files[index]!.name).map(nameKey));
    const folders = new Set(paths.flatMap(foldersOf).map(nameKey));
    const taken = new Set<string>();

    return paths.map((path, index) => {
        const reserved = path === files[index]!.name ? folders : new Set([...folders, ...unchanged]);
        let distinct = path;

        for (let count = 2; taken.has(nameKey(distinct)) || reserved.has(nameKey(distinct)) || (distinct !== path && given.has(nameKey(distinct))); count++) {
            distinct = numbered(path, count);
        }

        taken.add(nameKey(distinct));

        return distinct;
    });
}

export function baseNameOf(name: string): string {
    return name.slice(name.lastIndexOf('/') + 1);
}

// A file system takes 255 bytes for a name, and a title of 200 characters can be far more.
const ZIP_TITLE_MAX_BYTES = 200;

function withinBytes(text: string, max: number): string {
    const encoder = new TextEncoder();
    const characters = [...text];

    while (encoder.encode(characters.join('')).length > max) {
        characters.pop();
    }

    return characters.join('');
}

/* What a whole version is saved as, without what a file system refuses in a name. */
export function zipNameOf(artifact: Pick<Artifact, 'title'>, version: Pick<ArtifactVersion, 'number'>): string {
    const title = artifact.title
        // oxlint-disable-next-line no-control-regex -- a control character in a title is one of the things this takes out.
        .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s.]+/, '')
        .trim();

    return `${title === '' ? 'Output' : withinBytes(title, ZIP_TITLE_MAX_BYTES).trim()} v${version.number}.zip`;
}
