import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { readdir, stat } from 'node:fs/promises';
import { RESTORED_TEXT } from './session.ts';
import { SnapshotStore, scheduleSnapshots } from './snapshot-store.ts';
import { Recorder, makeHarness, type Harness } from './test-helpers.ts';

let harness: Harness;

beforeEach(async () => {
    harness = await makeHarness();
});

afterEach(async () => {
    jest.useRealTimers();
    await harness.cleanup();
});

describe('SnapshotStore', () => {
    test('writes into a private directory and reads back exactly what was written', async () => {
        await harness.snapshots.write('a', 'one');
        await harness.snapshots.write('a', 'two');
        expect(await harness.snapshots.read('a')).toBe('two');
        expect(await harness.snapshots.read('missing')).toBeNull();

        if (process.platform !== 'win32') {
            expect((await stat(harness.snapshots.dir)).mode & 0o777).toBe(0o700);
        }
        // No temp file may survive a completed write.
        expect(await readdir(harness.snapshots.dir)).toEqual(['a.txt']);

        await harness.snapshots.delete('a');
        expect(await harness.snapshots.read('a')).toBeNull();
    });

    test('keeps a hostile id inside the sessions directory', async () => {
        await harness.snapshots.write('../escape/../x', 'text');
        expect(await readdir(harness.snapshots.dir)).toEqual([`${encodeURIComponent('../escape/../x')}.txt`]);
        expect(await harness.snapshots.read('../escape/../x')).toBe('text');
    });
});

describe('snapshot and restore', () => {
    test('a snapshot of a live session restores into a new session with the marker', async () => {
        await harness.create('r1');
        harness.adapter.forSession('r1').emit('survives\r\n');

        const schedule = scheduleSnapshots(harness.manager, harness.snapshots);
        await schedule.flush();
        schedule.stop();
        expect(await harness.snapshots.read('r1')).toContain('survives');

        // A daemon restart: the old manager is gone, a new one over the same home finds only the file.
        harness.manager.killAll();
        await harness.adapter.forSession('r1').exited;
        const restarted = await makeHarness({}, harness.home);
        try {
            const recorder = new Recorder();
            restarted.manager.subscribe('c2', recorder.sink());
            await restarted.create('r1');
            const attached = await restarted.manager.attach('r1', 'c2', 80, 24);
            expect(attached.screen).toContain('survives');
            expect(attached.screen).toContain(RESTORED_TEXT);
            expect(attached.screen.indexOf('survives')).toBeLessThan(attached.screen.indexOf(RESTORED_TEXT));

            // The fresh shell writes below the marker.
            restarted.adapter.forSession('r1').emit('after\r\n');
            const screen = await restarted.manager.get('r1')!.serializeScreen();
            expect(screen.indexOf(RESTORED_TEXT)).toBeLessThan(screen.indexOf('after'));
        } finally {
            await restarted.cleanup();
        }
    });

    test('a pass writes only the sessions whose screen changed since the last one', async () => {
        const written: string[] = [];
        const store = new (class extends SnapshotStore {
            override write(sessionId: string, screen: string): Promise<void> {
                written.push(sessionId);
                return super.write(sessionId, screen);
            }
        })(harness.home);
        await harness.create('loud');
        await harness.create('quiet');
        const schedule = scheduleSnapshots(harness.manager, store);
        try {
            await schedule.flush();
            expect(written.sort()).toEqual(['loud', 'quiet']);

            written.length = 0;
            harness.adapter.forSession('loud').emit('more\r\n');
            await schedule.flush();
            expect(written).toEqual(['loud']);

            written.length = 0;
            await schedule.flush();
            expect(written).toEqual([]);
        } finally {
            schedule.stop();
        }
    });

    test('a write that failed is taken again by the next pass, however quiet the session stays', async () => {
        let failures = 1;
        const store = new (class extends SnapshotStore {
            override write(sessionId: string, screen: string): Promise<void> {
                if (failures > 0) {
                    failures -= 1;
                    return Promise.reject(new Error('disk full'));
                }
                return super.write(sessionId, screen);
            }
        })(harness.home);
        await harness.create('r1');
        harness.adapter.forSession('r1').emit('kept\r\n');
        const schedule = scheduleSnapshots(harness.manager, store);
        try {
            await expect(schedule.flush()).rejects.toThrow('disk full');
            await schedule.flush();
            expect(await harness.snapshots.read('r1')).toContain('kept');
        } finally {
            schedule.stop();
        }
    });

    test('a node deleted while its screen is on the way to the disk stays deleted', async () => {
        const writing = Promise.withResolvers<void>();
        const released = Promise.withResolvers<void>();
        const store = new (class extends SnapshotStore {
            override async write(sessionId: string, screen: string): Promise<void> {
                writing.resolve();
                await released.promise;
                return super.write(sessionId, screen);
            }
        })(harness.home);
        await harness.create('r1');
        harness.adapter.forSession('r1').emit('doomed\r\n');
        const schedule = scheduleSnapshots(harness.manager, store);
        try {
            const pass = schedule.flush();
            await writing.promise;
            await harness.manager.kill('r1');
            released.resolve();
            await pass;
            expect(await harness.snapshots.read('r1')).toBeNull();
        } finally {
            schedule.stop();
        }
    });

    test('a session that keeps writing waits for a quiet pass, and the final pass takes it at once', async () => {
        await harness.create('busy');
        const pty = harness.adapter.forSession('busy');
        const takenIds = async (final: boolean): Promise<string[]> => (await harness.manager.snapshotAll(final)).map((snapshot) => snapshot.sessionId);

        // The first pass saw it change since it never saw it at all.
        expect(await takenIds(false)).toEqual([]);
        pty.emit('one\r\n');
        expect(await takenIds(false)).toEqual([]);
        expect(await takenIds(false)).toEqual(['busy']);
        expect(await takenIds(false)).toEqual([]);

        pty.emit('two\r\n');
        expect(await takenIds(true)).toEqual(['busy']);
        expect(await takenIds(true)).toEqual([]);
    });

    test('a session that never goes quiet is still taken every third pass', async () => {
        await harness.create('busy');
        const pty = harness.adapter.forSession('busy');
        const taken: number[] = [];
        for (let pass = 0; pass < 9; pass++) {
            pty.emit(`pass ${pass}\r\n`);
            if ((await harness.manager.snapshotAll(false)).length > 0) {
                taken.push(pass);
            }
        }
        expect(taken).toEqual([2, 5, 8]);
    });

    test('the timer asks for quiet screens, and a flush asks for every change once the pass in flight is done', async () => {
        jest.useFakeTimers();
        const asked: boolean[] = [];
        const source = {
            snapshotAll: (final: boolean) => {
                asked.push(final);
                return Promise.resolve([
                    { sessionId: 't1', screen: `pass ${asked.length}`, deleted: () => false, saved: () => undefined, unsaved: () => undefined }
                ]);
            },
            packAtRest: () => Promise.resolve()
        };
        const schedule = scheduleSnapshots(source, harness.snapshots);
        try {
            jest.advanceTimersByTime(9_999);
            expect(asked).toEqual([]);
            jest.advanceTimersByTime(1);
            expect(asked).toEqual([false]);
            const flushing = schedule.flush();
            // A second flush meanwhile joins the first instead of queueing a third pass.
            const again = schedule.flush();
            expect(asked).toEqual([false]);
            await Promise.all([flushing, again]);
            expect(asked).toEqual([false, true]);
            expect(await harness.snapshots.read('t1')).toBe('pass 2');
        } finally {
            schedule.stop();
        }
    });
});
