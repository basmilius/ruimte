import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { managerSessions } from '../launches/sessions.ts';
import { RESTORED_TEXT } from './session.ts';
import { scheduleSnapshots } from './snapshot-store.ts';
import { makeHarness, Recorder, type Harness } from './test-helpers.ts';

let first: Harness;
const later: Harness[] = [];

beforeEach(async () => {
    first = await makeHarness();
    first.adapter.outlives = true;
});

afterEach(async () => {
    for (const harness of later.splice(0)) {
        await harness.cleanup();
    }

    await first.cleanup();
});

async function snapshot({ manager, snapshots }: Harness): Promise<void> {
    const schedule = scheduleSnapshots(manager, snapshots);
    await schedule.flush();
    schedule.stop();
}

/* A daemon that stops for the next one, and that next one over the same processes and the same home. */
async function restart(harness: Harness): Promise<{ harness: Harness; runs: { sessionId: string; run: string }[] }> {
    await snapshot(harness);
    harness.manager.handOver();
    await harness.manager.leave();
    const next = await makeHarness({ adapter: harness.adapter }, harness.home);
    later.push(next);

    return { harness: next, runs: await next.manager.takeOver() };
}

describe('a daemon that takes over from the last one', () => {
    test('a shell goes on under the same session, with its screen and what it printed in between', async () => {
        const created = await first.create('s1');
        const pty = first.adapter.forSession('s1');
        pty.emit('before\r\n');
        first.manager.resize('s1', 100, 30, 'c0');
        await snapshot(first);
        first.manager.handOver();
        await first.manager.leave();
        expect(pty.signals).toEqual([]);
        pty.emit('between\r\n');

        const next = await makeHarness({ adapter: first.adapter }, first.home);
        later.push(next);
        await next.manager.takeOver();
        const recorder = new Recorder();
        next.manager.subscribe('c1', recorder.sink());
        const attached = await next.manager.attach('s1', 'c1');
        expect(attached).toMatchObject({ cols: 100, rows: 30, exited: false });
        expect(attached.screen.match(/before/g)).toHaveLength(1);
        expect(attached.screen.indexOf('before')).toBeLessThan(attached.screen.indexOf('between'));
        expect(attached.screen).not.toContain(RESTORED_TEXT);
        expect(next.manager.list()).toMatchObject([
            { sessionId: 's1', pid: created.pid, createdAt: created.createdAt, cwd: created.cwd, shell: created.shell }
        ]);

        next.manager.write('s1', 'ls\n');
        expect(pty.typed).toBe('ls\n');
        expect(next.adapter.spawned).toHaveLength(0);
    });

    test('the agent stays live and its hooks still speak for the session', async () => {
        await first.create('s1', { agent: { kind: 'claude' } });
        const token = first.adapter.forSession('s1').options.env.RUIMTE_HOOK_TOKEN!;
        await first.manager.applyHook('claude', token, { hook_event_name: 'UserPromptSubmit', session_id: 'a1' });

        const { harness: next } = await restart(first);
        expect(next.manager.list()[0]?.agent).toMatchObject({ kind: 'claude', agentSessionId: 'a1', status: 'running', live: true });
        expect(next.manager.processTargets()[0]?.heardAt).toBeNumber();
        expect(await next.manager.applyHook('claude', token, { hook_event_name: 'Stop', session_id: 'a1' })).toBe('applied');
        expect(next.manager.list()[0]?.agent?.status).toBe('idle');
    });

    test('a held command still waits for a yes', async () => {
        await first.cleanup();
        first = await makeHarness({ commands: { approved: () => false, approve: async () => undefined } });
        first.adapter.outlives = true;
        await first.create('s1', { command: 'bun run dev' });

        const { harness: next } = await restart(first);
        expect(next.manager.list()[0]?.heldCommand).toBe('bun run dev');
        await next.manager.runHeld('s1');
        expect(first.adapter.forSession('s1').typed).toBe('bun run dev\n');
    });

    test('a shell that ended in between is listed as exited, with its last output', async () => {
        await first.create('s1');
        await snapshot(first);
        first.manager.handOver();
        await first.manager.leave();
        const pty = first.adapter.forSession('s1');
        pty.emit('last words\r\n');
        pty.exit(4);

        const next = await makeHarness({ adapter: first.adapter }, first.home);
        later.push(next);
        await next.manager.takeOver();
        expect(next.manager.list()).toMatchObject([{ sessionId: 's1', exited: true, exitCode: 4 }]);
        expect((await next.manager.attach('s1', 'c1')).screen).toContain('last words');
    });

    test('a daemon that crashed before its first snapshot leaves the whole output to the next', async () => {
        await first.create('s1');
        const pty = first.adapter.forSession('s1');
        pty.emit('all of it\r\n');
        await first.adapter.release('keep');

        const next = await makeHarness({ adapter: first.adapter }, first.home);
        later.push(next);
        await next.manager.takeOver();
        expect((await next.manager.attach('s1', 'c1')).screen).toContain('all of it');
    });

    test('a launch keeps what its run needs to know', async () => {
        const launches = managerSessions(first.manager, async () => null);
        await launches.create({ sessionId: 'launch-1', cwd: first.home, exec: 'bun run dev', env: {}, run: 'started' });
        launches.note('launch-1', 'stopping');

        expect((await restart(first)).runs).toEqual([{ sessionId: 'launch-1', run: 'stopping' }]);
    });
});

describe('a daemon that stops', () => {
    test('ends its shells when nothing follows it, and once an announced replacement did not come', async () => {
        let now = 0;
        await first.cleanup();
        first = await makeHarness({ now: () => now });
        first.adapter.outlives = true;
        await first.create('s1');
        first.manager.handOver();
        now = 60_000;
        await first.manager.leave();

        expect(first.adapter.released).toBe('end');
        expect(first.adapter.forSession('s1').signals).toEqual(['SIGHUP']);
    });

    test('ends a shell that would not outlive it and a login, whose client is gone by then', async () => {
        await first.create('login', { command: 'claude login', forClient: { clientId: 'c1', label: 'Claude login' } });
        first.adapter.outlives = false;
        await first.create('inside');
        first.manager.handOver();
        await first.manager.leave();

        expect(first.adapter.forSession('login').signals).toEqual(['SIGHUP']);
        expect(first.adapter.forSession('inside').signals).toEqual(['SIGHUP']);
        expect(first.manager.outlives('login')).toBe(false);
    });
});
