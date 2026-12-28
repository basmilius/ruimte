import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { link, mkdir, mkdtemp, open, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    captureFileTarget,
    createSaveDialog,
    numberedName,
    placeExclusive,
    SAVE_STREAM_PIECE_MAX,
    saveDialogFilters,
    SaveStreams,
    WrittenFiles
} from './save-streams';

const WINDOW = 1;
const OTHER_WINDOW = 2;

let folder: string;
let streams: SaveStreams;

beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ruimte-save-streams-'));
    streams = new SaveStreams();
});

afterEach(async () => {
    await rm(folder, { recursive: true, force: true });
});

function bytes(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

describe('the page that opened a save dialog', () => {
    test('a reload cancels every pending dialog from the old page and leaves the new one usable', async () => {
        const begin = createSaveDialog(streams);
        const contents = Object.assign(new EventEmitter(), { id: WINDOW, isDestroyed: () => false });
        const choice = Promise.withResolvers<string>();
        const first = begin(contents, () => choice.promise);
        const second = begin(contents, () => choice.promise);
        contents.emit('did-navigate');
        const current = await begin(contents, async () => join(folder, 'current.zip'));
        choice.resolve(join(folder, 'old.zip'));

        expect(await first).toBeNull();
        expect(await second).toBeNull();
        expect(contents.listenerCount('did-navigate')).toBe(1);
        expect(contents.listenerCount('destroyed')).toBe(1);

        if (current === null) {
            throw new Error('The new page could not save');
        }

        await streams.end(WINDOW, current);
        expect(await readdir(folder)).toEqual(['current.zip']);
    });

    test('closing the window cancels its pending choice and opens no more dialogs', async () => {
        const begin = createSaveDialog(streams);
        let destroyed = false;
        const contents = Object.assign(new EventEmitter(), { id: WINDOW, isDestroyed: () => destroyed });
        const choice = Promise.withResolvers<string>();
        const pending = begin(contents, () => choice.promise);
        destroyed = true;
        contents.emit('destroyed');
        choice.resolve(join(folder, 'old.zip'));

        expect(await pending).toBeNull();
        expect(
            await begin(contents, async () => {
                throw new Error('Should not ask for a path');
            })
        ).toBeNull();
        expect(await readdir(folder)).toEqual([]);
    });
});

describe('a save in pieces', () => {
    test('closing a window while a file opens leaves no partial file', async () => {
        const beginning = streams.begin(WINDOW, join(folder, 'build.zip'));
        const [begun, aborted] = await Promise.allSettled([beginning, streams.abortOwner(WINDOW)]);

        expect(aborted.status).toBe('fulfilled');
        expect(await readdir(folder)).toEqual([]);
        expect(begun.status).toBe('rejected');
    });

    test('a failed piece prevents a queued end from replacing an existing file', async () => {
        const target = join(folder, 'build.zip');
        await writeFile(target, 'previous');

        const failing = new SaveStreams(async (path) => {
            const file = await open(path, 'wx');

            return {
                close: () => file.close(),
                async writeFile() {
                    await file.writeFile('partial');

                    throw new Error('Out of space');
                }
            };
        });

        const id = await failing.begin(WINDOW, target);
        const [written, ended] = await Promise.allSettled([failing.write(WINDOW, id, bytes('piece')), failing.end(WINDOW, id)]);

        expect(written.status).toBe('rejected');
        expect(ended.status).toBe('rejected');
        expect(await readFile(target, 'utf8')).toBe('previous');
        expect(await readdir(folder)).toEqual(['build.zip']);
    });

    test('writes beside the target and takes its name only at the end', async () => {
        const target = join(folder, 'build.zip');
        const id = await streams.begin(WINDOW, target);
        await Promise.all([streams.write(WINDOW, id, bytes('one ')), streams.write(WINDOW, id, bytes('two ')), streams.write(WINDOW, id, bytes('three'))]);

        const before = await readdir(folder);
        expect(before).toHaveLength(1);
        expect(before[0]).toStartWith('.build.zip.');
        expect(before[0]).toEndWith('.part');

        expect(await streams.end(WINDOW, id)).toBe(target);
        expect(await readdir(folder)).toEqual(['build.zip']);
        expect(await readFile(target, 'utf8')).toBe('one two three');
    });

    test('an abort leaves nothing behind, and the id is gone after it', async () => {
        const id = await streams.begin(WINDOW, join(folder, 'build.zip'));
        await streams.write(WINDOW, id, bytes('half'));
        await streams.abort(WINDOW, id);
        expect(await readdir(folder)).toEqual([]);
        expect(() => streams.write(WINDOW, id, bytes('more'))).toThrow('No such save');
    });

    test('a failed close is reported and the partial file is still removed', async () => {
        const failing = new SaveStreams(async (path) => {
            const file = await open(path, 'wx');

            return {
                writeFile: file.writeFile.bind(file),
                async close() {
                    await file.close();

                    throw new Error('Close failed');
                }
            };
        });

        const id = await failing.begin(WINDOW, join(folder, 'build.zip'));

        await expect(failing.abort(WINDOW, id)).rejects.toThrow('Close failed');
        expect(await readdir(folder)).toEqual([]);
    });

    test('a window that goes takes its own saves along and leaves the others', async () => {
        const mine = await streams.begin(WINDOW, join(folder, 'mine.zip'));
        const theirs = await streams.begin(OTHER_WINDOW, join(folder, 'theirs.zip'));
        await streams.write(WINDOW, mine, bytes('a'));
        await streams.write(OTHER_WINDOW, theirs, bytes('b'));

        await streams.abortOwner(WINDOW);
        await streams.end(OTHER_WINDOW, theirs);
        expect(await readdir(folder)).toEqual(['theirs.zip']);
    });

    test('an id answers only the window that began it', async () => {
        const target = join(folder, 'build.zip');
        const id = await streams.begin(WINDOW, target);
        expect(() => streams.write(OTHER_WINDOW, id, bytes('x'))).toThrow('No such save');
        await expect(streams.end(OTHER_WINDOW, id)).rejects.toThrow('No such save');
        await streams.abort(OTHER_WINDOW, id);

        await streams.write(WINDOW, id, bytes('kept'));
        await streams.end(WINDOW, id);
        expect(await readFile(target, 'utf8')).toBe('kept');
    });

    test('a piece over the bound is refused and ends the save', async () => {
        const id = await streams.begin(WINDOW, join(folder, 'build.zip'));
        await streams.write(WINDOW, id, new Uint8Array(SAVE_STREAM_PIECE_MAX));
        await expect(streams.write(WINDOW, id, new Uint8Array(SAVE_STREAM_PIECE_MAX + 1))).rejects.toThrow('at most');
        expect(await readdir(folder)).toEqual([]);
        expect(() => streams.write(WINDOW, id, bytes('more'))).toThrow('No such save');
    });
});

describe('a recording or a screenshot saved into Downloads', () => {
    test('takes only a bare, visible mp4 or png name of the matching type', () => {
        expect(captureFileTarget(folder, 'Ruimte 2026-12-17 at 14.02.11.mp4', 'video/mp4')).toBe(join(folder, 'Ruimte 2026-12-17 at 14.02.11.mp4'));
        expect(captureFileTarget(folder, 'Canvas.png', 'image/png')).toBe(join(folder, 'Canvas.png'));
    });

    test('refuses a path, a hidden or odd name, another type or a mismatched one', () => {
        for (const [name, mime] of [
            ['../escape.mp4', 'video/mp4'],
            ['/tmp/clip.mp4', 'video/mp4'],
            ['sub/clip.mp4', 'video/mp4'],
            ['sub\\clip.mp4', 'video/mp4'],
            ['.hidden.mp4', 'video/mp4'],
            ['.mp4', 'video/mp4'],
            [' clip.mp4', 'video/mp4'],
            ['clip.mp4 ', 'video/mp4'],
            ['clip\u0000.mp4', 'video/mp4'],
            ['clip\n.mp4', 'video/mp4'],
            ['clip:1.mp4', 'video/mp4'],
            ['clip.webm', 'video/webm'],
            ['clip.MP4', 'video/mp4'],
            ['clip.app', 'video/mp4'],
            ['clip', 'video/mp4'],
            ['clip.mp4', 'image/png'],
            ['clip.png', 'video/mp4'],
            ['', 'video/mp4'],
            [`${'x'.repeat(300)}.mp4`, 'video/mp4']
        ]) {
            expect(captureFileTarget(folder, name, mime)).toBeNull();
        }

        expect(captureFileTarget(folder, 42, 'video/mp4')).toBeNull();
        expect(captureFileTarget(folder, 'clip.mp4', null)).toBeNull();
    });

    test('numbers a name the way a file manager numbers a copy', () => {
        expect(numberedName('/d/clip.mp4', 1)).toBe('/d/clip.mp4');
        expect(numberedName('/d/clip.mp4', 2)).toBe('/d/clip 2.mp4');
        expect(numberedName('/d/clip.v2.png', 3)).toBe('/d/clip.v2 3.png');
    });

    test('never replaces a file that is there, and says where it went', async () => {
        const target = join(folder, 'clip.mp4');
        await writeFile(target, 'earlier');
        await writeFile(join(folder, 'clip 2.mp4'), 'earlier too');

        const id = await streams.begin(WINDOW, target, 'new-name');
        await streams.write(WINDOW, id, bytes('new'));

        expect(await streams.end(WINDOW, id)).toBe(join(folder, 'clip 3.mp4'));
        expect(await readFile(target, 'utf8')).toBe('earlier');
        expect(await readFile(join(folder, 'clip 2.mp4'), 'utf8')).toBe('earlier too');
        expect(await readFile(join(folder, 'clip 3.mp4'), 'utf8')).toBe('new');
        expect((await readdir(folder)).sort()).toEqual(['clip 2.mp4', 'clip 3.mp4', 'clip.mp4']);
    });

    test('two windows saving one name at once each get a file of their own', async () => {
        const target = join(folder, 'clip.mp4');
        const mine = await streams.begin(WINDOW, target, 'new-name');
        const theirs = await streams.begin(OTHER_WINDOW, target, 'new-name');
        await streams.write(WINDOW, mine, bytes('mine'));
        await streams.write(OTHER_WINDOW, theirs, bytes('theirs'));

        const paths = await Promise.all([streams.end(WINDOW, mine), streams.end(OTHER_WINDOW, theirs)]);

        expect([...paths].sort()).toEqual([join(folder, 'clip 2.mp4'), target]);

        const contents = await Promise.all(paths.map((path) => readFile(path, 'utf8')));
        expect([...contents].sort()).toEqual(['mine', 'theirs']);
        expect((await readdir(folder)).sort()).toEqual(['clip 2.mp4', 'clip.mp4']);
    });

    test('a name taken between the check and the write moves on to the next number', async () => {
        const target = join(folder, 'clip.png');

        // Another program takes the name the moment this save would publish.
        const racing = new SaveStreams(undefined, async (from, to) => {
            if (to === target) {
                await writeFile(target, 'the other program');
            }

            await link(from, to);
        });

        const id = await racing.begin(WINDOW, target, 'new-name');
        await racing.write(WINDOW, id, bytes('screenshot'));

        expect(await racing.end(WINDOW, id)).toBe(join(folder, 'clip 2.png'));
        expect(await readFile(target, 'utf8')).toBe('the other program');
    });

    describe('on a disk without hard links', () => {
        const noLinks = async (): Promise<void> => {
            throw Object.assign(new Error('Not supported'), { code: 'ENOTSUP' });
        };

        test('still lands under its name, and never over a file that is there', async () => {
            const partial = join(folder, 'part');
            const target = join(folder, 'clip.mp4');
            await writeFile(partial, 'new');
            await placeExclusive(partial, target, noLinks);

            expect(await readFile(target, 'utf8')).toBe('new');

            await writeFile(partial, 'newer');

            await expect(placeExclusive(partial, target, noLinks)).rejects.toMatchObject({ code: 'EEXIST' });
            expect(await readFile(target, 'utf8')).toBe('new');
        });

        test('leaves nothing under the name when the file cannot be placed', async () => {
            await expect(placeExclusive(join(folder, 'missing'), join(folder, 'clip.mp4'), noLinks)).rejects.toMatchObject({ code: 'ENOENT' });
            expect(await readdir(folder)).toEqual([]);
        });
    });

    test('a failure other than a taken name ends the save and leaves no part behind', async () => {
        const failing = new SaveStreams(undefined, async () => {
            throw Object.assign(new Error('Read-only'), { code: 'EROFS' });
        });

        const id = await failing.begin(WINDOW, join(folder, 'clip.mp4'), 'new-name');
        await failing.write(WINDOW, id, bytes('x'));

        await expect(failing.end(WINDOW, id)).rejects.toThrow('Read-only');
        expect(await readdir(folder)).toEqual([]);
    });
});

describe('showing a file a page saved', () => {
    const shown: string[] = [];
    let written: WrittenFiles;

    beforeEach(() => {
        shown.length = 0;
        written = new WrittenFiles();
    });

    function pageOf(id: number) {
        return Object.assign(new EventEmitter(), { id });
    }

    async function save(page: ReturnType<typeof pageOf>, name: string): Promise<string> {
        return written.end(streams, page, await streams.begin(page.id, join(folder, name)));
    }

    function reveal(page: ReturnType<typeof pageOf>, path: unknown): Promise<boolean> {
        return written.reveal(page, path, (own) => shown.push(own));
    }

    test('shows it, and again on a second click', async () => {
        const page = pageOf(WINDOW);
        const path = await save(page, 'plan.pdf');

        expect(await reveal(page, path)).toBe(true);
        expect(await reveal(page, path)).toBe(true);
        expect(shown).toEqual([path, path]);
    });

    test('shows a capture under the free name it was published under', async () => {
        const page = pageOf(WINDOW);
        await writeFile(join(folder, 'clip.png'), 'earlier');
        const path = await written.end(streams, page, await streams.begin(WINDOW, join(folder, 'clip.png'), 'new-name'));

        expect(path).toBe(join(folder, 'clip 2.png'));
        expect(await reveal(page, join(folder, 'clip.png'))).toBe(false);
        expect(await reveal(page, path)).toBe(true);
        expect(shown).toEqual([path]);
    });

    test('refuses a path this page did not save, also one another window did', async () => {
        const page = pageOf(WINDOW);
        const other = pageOf(OTHER_WINDOW);
        const path = await save(page, 'plan.pdf');
        await save(other, 'theirs.pdf');
        await writeFile(join(folder, 'secret.txt'), 'x');

        expect(await reveal(page, join(folder, 'secret.txt'))).toBe(false);
        expect(await reveal(page, join(folder, 'theirs.pdf'))).toBe(false);
        expect(await reveal(other, path)).toBe(false);
        expect(await reveal(pageOf(3), path)).toBe(false);
        expect(await reveal(page, { path })).toBe(false);
        expect(shown).toEqual([]);
    });

    test.each(['did-navigate', 'render-process-gone', 'destroyed'])('forgets everything after %s', async (event) => {
        const page = pageOf(WINDOW);
        const path = await save(page, 'plan.pdf');
        page.emit(event);

        expect(await reveal(page, path)).toBe(false);
        expect(shown).toEqual([]);
    });

    test.each(['did-navigate', 'render-process-gone', 'destroyed'])('a save that ends after %s is not for the page that came next', async (event) => {
        const page = pageOf(WINDOW);
        const id = await streams.begin(WINDOW, join(folder, 'plan.pdf'));
        const ending = written.end(streams, page, id);
        page.emit(event);
        const path = await ending;

        expect(await readdir(folder)).toEqual(['plan.pdf']);
        expect(await reveal(page, path)).toBe(false);
        expect(shown).toEqual([]);
    });

    test('a page that goes while the file is looked up shows nothing', async () => {
        const page = pageOf(WINDOW);
        const path = await save(page, 'plan.pdf');
        const asked = reveal(page, path);
        page.emit('did-navigate');

        expect(await asked).toBe(false);
        expect(shown).toEqual([]);
    });

    test('refuses a save that was aborted', async () => {
        const page = pageOf(WINDOW);
        const target = join(folder, 'plan.pdf');
        await writeFile(target, 'previous');
        await save(page, 'other.pdf');
        await streams.abort(WINDOW, await streams.begin(WINDOW, target));

        expect(await reveal(page, target)).toBe(false);
    });

    test('refuses once the file is gone, or a folder or a link stands under its name', async () => {
        const page = pageOf(WINDOW);
        const path = await save(page, 'plan.pdf');
        await rm(path);
        expect(await reveal(page, path)).toBe(false);

        await mkdir(path);
        expect(await reveal(page, path)).toBe(false);

        await rm(path, { recursive: true });
        await writeFile(join(folder, 'elsewhere.txt'), 'x');
        await symlink(join(folder, 'elsewhere.txt'), path);
        expect(await reveal(page, path)).toBe(false);
        expect(shown).toEqual([]);
    });
});

describe('a save under a long name', () => {
    // 255 bytes, the longest name a file system takes, once in single and once in double byte characters.
    test.each([[`${'a'.repeat(251)}.txt`], [`${'é'.repeat(125)}a.txt`]])('lands under the name the person typed, %#', async (name) => {
        const id = await streams.begin(WINDOW, join(folder, name));
        await streams.write(WINDOW, id, bytes('notes'));

        expect(await streams.end(WINDOW, id)).toBe(join(folder, name));
        expect(await readdir(folder)).toEqual([name]);
        expect(await readFile(join(folder, name), 'utf8')).toBe('notes');
    });
});

describe('the filter of a save dialog', () => {
    test('filters on the extension of the suggested name', () => {
        expect(saveDialogFilters('drawing.svg', 'image/svg+xml')).toEqual([{ name: 'image/svg+xml', extensions: ['svg'] }]);
        expect(saveDialogFilters('archive.tar.gz', 'application/gzip')).toEqual([{ name: 'application/gzip', extensions: ['gz'] }]);
    });

    test.each([['README'], ['Notes v1.2 final'], ['.bashrc'], ['report.'], ['data.not-an-ext']])('has no filter for %p, which has no extension', (name) => {
        expect(saveDialogFilters(name, 'text/plain')).toEqual([]);
    });
});
