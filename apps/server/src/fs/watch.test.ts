import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DirectoryWatcher } from '@adecore/agents';
import { FakeWatch } from '@adecore/agents/testing';
import type { FsChangedEvent } from '@ruimte/contracts';
import { MAX_CHANGED_PATHS, SharedWatch } from '../disk/shared-watch.ts';
import type { SessionEvent } from '../wire.ts';
import { FolderWatcher } from './watch.ts';

// Nothing touches the disk: the fake watch reports whatever a test emits.
const root = resolve('/work/repo');

let fake: FakeWatch;
let changes: FsChangedEvent[];

function sink(event: SessionEvent): void {
    if (event.event === 'fs.changed') {
        changes.push(event.payload);
    }
}

/* A watcher on a platform that watches a tree in one call, or on one that watches a directory at a time. */
function watcherOn(platform: NodeJS.Platform): FolderWatcher {
    const watcher = new FolderWatcher(platform, fake, 0);
    watcher.subscribe('client-1', sink);
    return watcher;
}

/* A watcher whose streams each count as started only once a test calls their entry in `starts`. */
function watcherWithHeldStarts(): { watcher: FolderWatcher; starts: Array<() => unknown> } {
    const starts: Array<() => unknown> = [];
    const watcher = new FolderWatcher(
        'darwin',
        {
            watch: fake.watch,
            schedule(callback, ms) {
                if (ms === 100) {
                    starts.push(callback);
                    return () => undefined;
                }
                return fake.schedule(callback, ms);
            }
        },
        100
    );

    return { watcher, starts };
}

beforeEach(() => {
    fake = new FakeWatch();
    changes = [];
});

describe('FolderWatcher', () => {
    test('reports the directory a write touched, once per burst', async () => {
        const watcher = watcherOn('darwin');
        await watcher.watch('client-1', root);
        fake.on(root).emit(join('src', 'a.ts'));
        fake.on(root).emit(join('src', 'b.ts'));
        expect(fake.pending).toBe(1);
        expect(changes).toEqual([]);

        await fake.settle();
        expect(changes).toEqual([{ root, paths: [join(root, 'src')], changedPaths: [join(root, 'src', 'a.ts'), join(root, 'src', 'b.ts')] }]);
    });

    test('a burst past the limit names only its directories', async () => {
        const watcher = watcherOn('darwin');
        await watcher.watch('client-1', root);
        for (let i = 0; i <= MAX_CHANGED_PATHS; i++) {
            fake.on(root).emit(join('src', `${i}.ts`));
        }

        await fake.settle();
        expect(changes).toEqual([{ root, paths: [join(root, 'src')] }]);
    });

    test('a change without a name reports the root', async () => {
        const watcher = watcherOn('darwin');
        await watcher.watch('client-1', root);
        fake.on(root).emit(null);
        await fake.settle();
        expect(changes).toEqual([{ root, paths: [root] }]);
    });

    test('a client that unwatches hears nothing more', async () => {
        const watcher = watcherOn('darwin');
        await watcher.watch('client-1', root);
        fake.on(root).emit('c.ts');
        watcher.unwatch('client-1', root);
        expect(fake.pending).toBe(0);
        expect(fake.openOn(root)).toEqual([]);
    });

    test('a disconnect drops every watch the client had', async () => {
        const watcher = watcherOn('linux');
        await watcher.watch('client-1', root);
        await watcher.watch('client-1', join(root, 'src'));
        expect(fake.watchers.map((watch) => watch.recursive)).toEqual([false, false]);
        fake.on(join(root, 'src')).emit('d.ts');

        watcher.detachAll('client-1');
        expect(fake.pending).toBe(0);
        expect(fake.watchers.every((watch) => watch.closed)).toBe(true);
    });

    test('a second watch of the same folder opens no second watcher, so nothing outlives the client', async () => {
        const watcher = watcherOn('linux');
        await watcher.watch('client-1', root);
        await watcher.watch('client-1', root);
        expect(fake.openOn(root)).toHaveLength(1);

        watcher.detachAll('client-1');
        expect(fake.openOn(root)).toHaveLength(0);
    });

    test('a recursive watch covers the folders under it, whichever came first', async () => {
        const watcher = watcherOn('darwin');
        await watcher.watch('client-1', join(root, 'src'));
        await watcher.watch('client-1', root);
        expect(fake.openOn(join(root, 'src'))).toEqual([]);

        await watcher.watch('client-1', join(root, 'lib'));
        expect(fake.watchers.map((watch) => watch.path)).toEqual([join(root, 'src'), root]);
    });

    test('a folder that cannot be watched is a watch that never fires, not a throw', async () => {
        const watcher = new FolderWatcher('darwin', {
            watch: () => {
                throw new Error('ENOENT');
            },
            schedule: fake.schedule
        });
        await expect(watcher.watch('client-1', join(root, 'nowhere'))).resolves.toBeUndefined();
    });
});

test('a watch the platform gave up on is reported once, and the next request opens a new one', async () => {
    const failures: Array<(error: Error) => void> = [];
    const shared = new SharedWatch({
        platform: 'darwin',
        seams: {
            schedule: fake.schedule,
            watch(path, options, listener) {
                const watcher = fake.watch(path, options, listener);

                return { on: (_event, fail) => failures.push(fail), close: () => watcher.close() };
            }
        }
    });
    const watcher = new FolderWatcher('darwin', shared, 0);
    watcher.subscribe('client-1', sink);
    await watcher.watch('client-1', root);

    failures[0]!(new Error('lost'));
    expect(changes).toEqual([{ root, paths: [root] }]);
    expect(fake.openOn(root)).toEqual([]);

    const nested = join(root, 'src');
    await watcher.watch('client-1', nested);
    fake.on(nested).emit('a.ts');
    await fake.settle();
    expect(changes.at(-1)).toEqual({ root: nested, paths: [nested], changedPaths: [join(nested, 'a.ts')] });
});

describe('watch startup handoff', () => {
    test('joining a pending watch waits for the same readiness barrier', async () => {
        const watcher = new FolderWatcher('darwin', fake, 100);
        try {
            const first = watcher.watch('client-1', root);
            const joined = watcher.watch('client-1', join(root, 'src'));
            let ready = false;
            void joined.then(() => {
                ready = true;
            });
            await Promise.resolve();
            expect(ready).toBe(false);
            await fake.settle();
            await Promise.all([first, joined]);
            expect(ready).toBe(true);
        } finally {
            watcher.detachAll('client-1');
        }
    });

    test('a pending child follows its parent barrier and transfers queued changes', async () => {
        const { watcher, starts } = watcherWithHeldStarts();
        watcher.subscribe('client-1', sink);
        try {
            const child = join(root, 'src');
            const childReady = watcher.watch('client-1', child);
            fake.on(child).emit('a.ts');
            const parentReady = watcher.watch('client-1', root);
            expect(fake.openOn(child)).toHaveLength(0);
            let readable = false;
            void childReady.then(() => {
                readable = true;
            });
            starts[0]!();
            await Promise.resolve();
            expect(readable).toBe(false);
            starts[1]!();
            await Promise.all([childReady, parentReady]);
            expect(readable).toBe(true);
            await fake.settle();
            expect(changes).toEqual([{ root, paths: [child], changedPaths: [join(child, 'a.ts')] }]);
        } finally {
            watcher.detachAll('client-1');
        }
    });

    test('a canceled readiness barrier leaves a replacement registration alone', async () => {
        const { watcher, starts } = watcherWithHeldStarts();
        try {
            const first = watcher.watch('client-1', root);
            watcher.unwatch('client-1', root);
            const next = watcher.watch('client-1', root);
            const handle = fake.on(root);
            starts[0]!();
            await first;
            expect(handle.closed).toBe(false);
            starts[1]!();
            await next;
            expect(fake.openOn(root)).toEqual([handle]);
        } finally {
            watcher.detachAll('client-1');
        }
    });
});

test('an unnamed change makes a mixed burst broad, including across watch replacement', async () => {
    const watcher = watcherOn('darwin');
    const child = join(root, 'src');
    await watcher.watch('client-1', child);
    fake.on(child).emit(null);
    await watcher.watch('client-1', root);
    fake.on(root).emit('other.txt');
    await fake.settle();
    expect(changes).toEqual([{ root, paths: [root, child] }]);

    fake.on(root).emit(join('src', 'a.ts'));
    await fake.settle();
    expect(changes[1]?.changedPaths).toEqual([join(child, 'a.ts')]);
    watcher.detachAll('client-1');
});

describe('the wait for a stream to start', () => {
    let project: string;
    let now: number;
    let waits: Array<{ ms: number; end: () => unknown }>;
    let failures: Array<(error: Error) => void>;
    let shared: SharedWatch;
    let watcher: FolderWatcher;

    beforeEach(async () => {
        // On disk, since a folder only counts as covered by the name the platform knows it by.
        project = await mkdtemp(join(tmpdir(), 'ruimte-stream-'));
        await mkdir(join(project, 'src'));
        now = 1000;
        waits = [];
        failures = [];

        shared = new SharedWatch({
            platform: 'darwin',
            now: () => now,
            seams: {
                watch(path, options, listener) {
                    const handle = fake.watch(path, options, listener);

                    return { on: (_event, fail) => failures.push(fail), close: () => handle.close() };
                },
                schedule(callback, ms) {
                    const wait = { ms, end: callback };
                    waits.push(wait);

                    return () => {
                        waits = waits.filter((entry) => entry !== wait);
                    };
                }
            }
        });

        watcher = new FolderWatcher('darwin', shared, 200);
        watcher.subscribe('client-1', sink);
    });

    afterEach(async () => {
        watcher.detachAll('client-1');
        await rm(project, { recursive: true, force: true });
    });

    function gitWatches(path: string): DirectoryWatcher {
        return shared.watch(path, { recursive: true }, () => undefined);
    }

    /* How long a watch of `path` holds its answer. */
    function waitFor(path: string): number {
        waits = [];
        void watcher.watch('client-1', path);

        return waits[0]?.ms ?? 0;
    }

    test('a folder on a stream that has run for long answers at once', async () => {
        gitWatches(project);
        now += 5000;

        await watcher.watch('client-1', join(project, 'src'));
        expect(waits).toEqual([]);
    });

    test('a folder on a young stream waits only for the rest', () => {
        gitWatches(project);
        now += 50;

        expect(waitFor(join(project, 'src'))).toBe(150);
    });

    test('a folder no stream covers waits in full', () => {
        gitWatches(join(project, 'src'));
        now += 5000;

        expect(waitFor(project)).toBe(200);
    });

    test('a stream that failed and was opened again starts a new wait', () => {
        gitWatches(project);
        now += 5000;
        failures[0]!(new Error('lost'));
        gitWatches(project);
        now += 20;

        expect(waitFor(join(project, 'src'))).toBe(180);
    });

    test('another folder that joins or leaves starts the wait over, as the platform starts its one stream over', () => {
        gitWatches(project);
        now += 5000;
        const other = gitWatches(join(tmpdir(), 'ruimte-other'));
        now += 50;
        expect(waitFor(join(project, 'src'))).toBe(150);

        watcher.detachAll('client-1');
        now += 5000;
        other.close();
        now += 80;
        expect(waitFor(join(project, 'src'))).toBe(120);
    });

    test('a parent that takes over a folder with a stream of its own waits, since closing that one starts the stream over', async () => {
        const child = join(project, 'src');
        void watcher.watch('client-1', child);
        gitWatches(project);
        now += 5000;

        expect(waitFor(project)).toBe(200);
        expect(fake.openOn(child)).toEqual([]);
    });

    test('a pending folder answers only once the parent that replaced it is ready', async () => {
        let readable = false;
        void watcher.watch('client-1', join(project, 'src')).then(() => {
            readable = true;
        });
        now += 150;
        const parent = watcher.watch('client-1', project);
        expect(waits.map((wait) => wait.ms)).toEqual([200, 200]);

        waits[0]!.end();
        await Promise.resolve();
        await Promise.resolve();
        expect(readable).toBe(false);

        waits[1]!.end();
        await parent;
        await Promise.resolve();
        expect(readable).toBe(true);
    });

    // Windows makes no symlink without a right most people lack.
    test.skipIf(process.platform === 'win32')(
        'a folder reached through a symlink keeps the full wait, since the stream reports nothing by that name',
        async () => {
            await symlink(join(project, 'src'), join(project, 'link'));
            gitWatches(project);
            now += 5000;

            expect(waitFor(join(project, 'link'))).toBe(200);
        }
    );

    test('a folder asked for in another casing keeps the full wait', () => {
        gitWatches(project);
        now += 5000;

        expect(waitFor(join(project, 'SRC'))).toBe(200);
    });
});
