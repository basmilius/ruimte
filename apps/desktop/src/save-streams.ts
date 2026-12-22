import { randomUUID } from 'node:crypto';
import { link, lstat, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { isCaptureName } from '@ruimte/desktop-bridge';

/* Four times the largest piece of a `bytes.read`, so a page cannot hand the main process a whole file at once. */
export const SAVE_STREAM_PIECE_MAX = 1024 * 1024;

type SaveFile = Pick<FileHandle, 'close' | 'writeFile'>;

/* `replace`: the target a person picked in a dialog, which they agreed to replace. `new-name`: a file the shell names itself, which never replaces one. */
export type SavePublish = 'replace' | 'new-name';

interface OpenSave {
    owner: number;
    target: string;
    publish: SavePublish;
    partial: string;
    file: Promise<SaveFile>;
    /* Every write, end and abort waits on the one before, so pieces land in the order they were sent. */
    tail: Promise<SaveFile>;
}

// A file system takes 255 bytes per name, and `.<name>.<uuid>.part` adds 43 to the part of the name it keeps.
const PARTIAL_NAME_KEEPS_BYTES = 255 - 43;

/* The hidden file beside the target, cut to fit, so any name the file system takes for the target saves too. */
function partialPath(target: string, id: string): string {
    let kept = '';
    let bytes = 0;

    // Whole characters only, so a cut never splits one into bytes that are no UTF-8.
    for (const character of basename(target)) {
        bytes += Buffer.byteLength(character);

        if (bytes > PARTIAL_NAME_KEEPS_BYTES) {
            break;
        }

        kept += character;
    }

    return join(dirname(target), `.${kept}.${id}.part`);
}

function reportDiscardFailure(error: unknown): void {
    console.warn('Could not discard an unfinished save', error);
}

/* Gives `to` the bytes of `from`, failing with `EEXIST` when `to` exists, so two writers never share a name. */
export type PlaceExclusive = (from: string, to: string) => Promise<void>;

function errorCode(error: unknown): unknown {
    return typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
}

/*
 * A hard link is atomic and exclusive. A disk without links (FAT, some network shares) gets the name
 * claimed with an empty file first, which the finished one then replaces, so a half file never shows.
 */
export async function placeExclusive(from: string, to: string, hardLink: PlaceExclusive = link): Promise<void> {
    try {
        await hardLink(from, to);

        return;
    } catch (error) {
        if (errorCode(error) === 'EEXIST') {
            throw error;
        }
    }

    const claim = await open(to, 'wx');

    try {
        await claim.close();
        await rename(from, to);
    } catch (error) {
        await rm(to, { force: true }).catch(reportDiscardFailure);

        throw error;
    }
}

/*
 * Where a recording or a screenshot goes in its folder: only a bare, visible file name ending in `.mp4` or
 * `.png`, of the matching type, so a page names a file and never a place. Null for anything else.
 */
export function captureFileTarget(folder: string, name: unknown, mime: unknown): string | null {
    return typeof name === 'string' && typeof mime === 'string' && isCaptureName(name, mime) ? join(folder, name) : null;
}

/* How far the numbers go before a save gives up; a folder with a thousand clips of one name is no folder a person keeps. */
const NEW_NAME_TRIES = 1000;

/* `name.mp4`, then `name 2.mp4`, `name 3.mp4`, as the file managers number a copy. */
export function numberedName(target: string, number: number): string {
    if (number < 2) {
        return target;
    }

    const extension = extname(target);

    return `${target.slice(0, target.length - extension.length)} ${number}${extension}`;
}

/* Publishes the finished bytes under the first free name, never over a file, also when another save takes a name at the same time. */
async function publishUnderNewName(partial: string, target: string, place: PlaceExclusive): Promise<string> {
    for (let number = 1; number <= NEW_NAME_TRIES; number++) {
        const candidate = numberedName(target, number);

        try {
            await place(partial, candidate);

            return candidate;
        } catch (error) {
            if (errorCode(error) !== 'EEXIST') {
                throw error;
            }
        }
    }

    throw new Error(`No free name for ${basename(target)}`);
}

/*
 * Files a page writes piece by piece to a place a person picked. The bytes go to a hidden file beside
 * the target, which takes the target's name only at the end, so a save that breaks off never leaves a
 * half file under the name a person chose. An id answers only the owner (a window) that began it.
 * A recording or a screenshot goes to its folder under a name the shell checked (`captureFileTarget`) and
 * is published under a free name instead of replacing one.
 */
export class SaveStreams {
    private readonly saves = new Map<string, OpenSave>();
    private readonly create: (path: string) => Promise<SaveFile>;
    private readonly place: PlaceExclusive;

    constructor(create: (path: string) => Promise<SaveFile> = (path) => open(path, 'wx'), place: PlaceExclusive = (from, to) => placeExclusive(from, to)) {
        this.create = create;
        this.place = place;
    }

    async begin(owner: number, target: string, publish: SavePublish = 'replace'): Promise<string> {
        const id = randomUUID();
        const partial = partialPath(target, id);
        // A window can close before the disk answers. Its cleanup must see the pending open too.
        const file = this.create(partial);
        this.saves.set(id, { owner, target, publish, partial, file, tail: file });

        try {
            await file;
        } catch (error) {
            this.saves.delete(id);

            throw error;
        }

        if (!this.saves.has(id)) {
            throw new Error('Save canceled');
        }

        return id;
    }

    write(owner: number, id: string, bytes: Uint8Array): Promise<void> {
        const save = this.owned(owner, id);
        if (!(bytes instanceof Uint8Array) || bytes.length > SAVE_STREAM_PIECE_MAX) {
            return this.abort(owner, id).then(() => {
                throw new Error(`A piece holds at most ${SAVE_STREAM_PIECE_MAX} bytes`);
            });
        }

        // writeFile handles short writes. Keep failures on the chain so a queued end cannot rename a partial file.
        save.tail = save.tail.then(async (file) => {
            await file.writeFile(bytes);

            return file;
        });

        return save.tail.then(() => undefined);
    }

    async end(owner: number, id: string): Promise<string> {
        const save = this.owned(owner, id);
        this.saves.delete(id);
        try {
            const file = await save.tail;
            await file.close();
            if (save.publish === 'new-name') {
                const path = await publishUnderNewName(save.partial, save.target, this.place);
                // The file is out under its name; a hidden part left behind is no reason to say the save failed.
                await rm(save.partial, { force: true }).catch(reportDiscardFailure);

                return path;
            }
            await rename(save.partial, save.target);
        } catch (error: unknown) {
            // The caller needs the write or rename failure even if cleanup failed too.
            await this.discard(save).catch(reportDiscardFailure);

            throw error;
        }
        return save.target;
    }

    async abort(owner: number, id: string): Promise<void> {
        const save = this.saves.get(id);
        if (save === undefined || save.owner !== owner) {
            return;
        }
        this.saves.delete(id);
        await this.discard(save);
    }

    /* Everything a window still had open, when it goes or loads another page. */
    async abortOwner(owner: number): Promise<void> {
        const saves = [...this.saves.entries()].filter(([, save]) => save.owner === owner);
        for (const [id] of saves) {
            this.saves.delete(id);
        }
        await Promise.all(saves.map(([, save]) => this.discard(save)));
    }

    private owned(owner: number, id: string): OpenSave {
        const save = this.saves.get(id);
        if (save === undefined || save.owner !== owner) {
            throw new Error('No such save');
        }
        return save;
    }

    private async discard(save: OpenSave): Promise<void> {
        const file = await save.file.catch(() => null);

        if (file === null) {
            // An exclusive open that failed never gave us a file to remove.
            return;
        }

        await Promise.allSettled([save.tail]);

        try {
            await file.close();
        } finally {
            await rm(save.partial, { force: true });
        }
    }
}

interface SavePage {
    readonly id: number;
    isDestroyed(): boolean;
    on(event: 'did-navigate', listener: () => void): void;
    once(event: 'destroyed', listener: () => void): void;
}

interface WritingPage {
    readonly id: number;
    on(event: 'did-navigate' | 'render-process-gone', listener: () => void): void;
    once(event: 'destroyed', listener: () => void): void;
}

/*
 * What each page wrote through a save stream, which is all it may show in the file manager. A page that navigates, loses
 * its renderer or goes starts over with nothing.
 */
export class WrittenFiles {
    private readonly byPage = new Map<number, Set<string>>();

    /* Ends a save and keeps its path for the page that asked. */
    async end(streams: SaveStreams, contents: WritingPage, id: string): Promise<string> {
        const written = this.of(contents);
        const path = await streams.end(contents.id, id);

        // The page can go while the disk works. What it wrote is not for the page after it.
        if (this.byPage.get(contents.id) === written) {
            written.add(path);
        }

        return path;
    }

    /* False for a path this page did not write, or where that file no longer is, such as a folder or a link that took its name. */
    async reveal(contents: Pick<WritingPage, 'id'>, path: unknown, show: (path: string) => void): Promise<boolean> {
        const written = this.byPage.get(contents.id);

        if (typeof path !== 'string' || written?.has(path) !== true) {
            return false;
        }

        const isFile = await lstat(path).then(
            (stats) => stats.isFile(),
            () => false
        );

        if (!isFile || this.byPage.get(contents.id) !== written) {
            return false;
        }

        show(path);

        return true;
    }

    private of(contents: WritingPage): Set<string> {
        const owner = contents.id;
        const known = this.byPage.get(owner);

        if (known !== undefined) {
            return known;
        }

        const written = new Set<string>();
        const startOver = (): void => void this.byPage.set(owner, new Set());
        this.byPage.set(owner, written);
        contents.on('did-navigate', startOver);
        contents.on('render-process-gone', startOver);
        contents.once('destroyed', () => this.byPage.delete(owner));

        return written;
    }
}

/* The last part of a name after a dot with something before it, of a few letters or digits: what a save dialog can filter on. */
const SAVE_EXTENSION = /[^.]\.([a-z0-9]{1,10})$/i;

/*
 * The save dialog's filter for a suggested name: its own extension, or none. A filter of a name without one would have
 * macOS append the whole name, so `README` would land as `README.README`.
 */
export function saveDialogFilters(suggestedName: string, mime: string): { name: string; extensions: string[] }[] {
    const extension = SAVE_EXTENSION.exec(suggestedName)?.[1];

    return extension === undefined ? [] : [{ name: mime, extensions: [extension] }];
}

/* A reload keeps the window but loses the caller, even while the dialog is up. */
export function createSaveDialog(streams: SaveStreams) {
    const pages = new Map<number, symbol>();

    return async (contents: SavePage, choosePath: () => Promise<string | null>, publish: SavePublish = 'replace'): Promise<string | null> => {
        if (contents.isDestroyed()) {
            return null;
        }

        const owner = contents.id;

        if (!pages.has(owner)) {
            pages.set(owner, Symbol());

            contents.on('did-navigate', () => {
                pages.set(owner, Symbol());
                void streams.abortOwner(owner).catch(reportDiscardFailure);
            });

            contents.once('destroyed', () => {
                pages.delete(owner);
                void streams.abortOwner(owner).catch(reportDiscardFailure);
            });
        }

        const page = pages.get(owner);
        const path = await choosePath();

        if (path === null || contents.isDestroyed() || pages.get(owner) !== page) {
            return null;
        }

        return streams.begin(owner, path, publish);
    };
}
