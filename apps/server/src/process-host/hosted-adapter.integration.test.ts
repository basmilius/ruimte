import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { BunPtyAdapter } from '../pty/bun-pty.ts';
import { SessionManager } from '../sessions/manager.ts';
import { OPEN_BOUNDS } from '../sessions/open-bounds-test-helpers.ts';
import { scheduleSnapshots, SnapshotStore } from '../sessions/snapshot-store.ts';
import { testPath, waitFor, waitForAsync } from '../sessions/test-helpers.ts';
import { HostedPtyAdapter } from './hosted-adapter.ts';
import { ProcessHosts } from './hosts.ts';
import { hostCommand, startHost } from './start-host.ts';

/* What no fake can prove: that a real shell lives in a process of its own and goes on under a second daemon. */

let home: string;
let folder: string;
let managers: SessionManager[];

interface Daemon {
    manager: SessionManager;
    adapter: HostedPtyAdapter;
    stop(how: 'hand over' | 'end' | 'crash'): Promise<void>;
}

function daemon(build: string | null = 'b1'): Daemon {
    const hosts = new ProcessHosts({
        folder,
        build,
        start: (socketPath) =>
            startHost(socketPath, {
                command: hostCommand(false, process.execPath, ['--conditions=source'], join(import.meta.dir, '..')),
                cwd: home,
                logPath: join(folder, 'host.log'),
                inUnit: false
            }),
        outlives: () => true,
        newId: () => crypto.randomUUID().slice(0, 8)
    });
    const adapter = new HostedPtyAdapter(hosts, new BunPtyAdapter());
    const snapshots = new SnapshotStore(home);
    const manager = new SessionManager({ ...OPEN_BOUNDS, adapter, snapshots, env: { PATH: testPath, HOME: home, PS1: '$ ' } });
    const schedule = scheduleSnapshots(manager, snapshots, 60_000);
    managers.push(manager);

    return {
        manager,
        adapter,
        async stop(how) {
            schedule.stop();

            if (how === 'crash') {
                await adapter.release('keep');

                return;
            }

            await schedule.flush();

            if (how === 'hand over') {
                manager.handOver();
            }

            await manager.leave();
        }
    };
}

async function sockets(): Promise<string[]> {
    return (await readdir(folder)).filter((name) => name.endsWith('.sock'));
}

async function screenHas(manager: SessionManager, sessionId: string, text: string): Promise<void> {
    await waitForAsync(async () => (await manager.get(sessionId)!.plainText()).includes(text), `${text} on the screen of ${sessionId}`, 10_000);
}

beforeEach(async () => {
    // Short, since the path of a socket is.
    home = await realpath(await mkdtemp('/tmp/ruimte-host-'));
    folder = join(home, 'hosts');
    managers = [];
});

afterEach(async () => {
    for (const manager of managers) {
        await manager.leave();
    }

    await rm(home, { recursive: true, force: true });
});

const unix = test.skipIf(process.platform === 'win32');

for (const how of ['hand over', 'crash'] as const) {
    unix(`a shell goes on after a ${how}, with what it held and what it printed meanwhile`, async () => {
        const first = daemon();
        const { pid } = await first.manager.create({ sessionId: 's1', cols: 80, rows: 24, cwd: home, shell: '/bin/sh', args: [] });
        first.manager.write('s1', 'KEPT=yes; echo first-$KEPT; (read line < go; echo meanwhile) &\n');
        await screenHas(first.manager, 's1', 'first-yes');
        await first.stop(how);

        const second = daemon();
        await second.manager.takeOver();
        expect(second.manager.list()).toMatchObject([{ sessionId: 's1', pid, exited: false }]);
        await screenHas(second.manager, 's1', 'first-yes');
        second.manager.write('s1', 'echo second-$KEPT; exit 7\n');
        await waitFor(() => second.manager.list()[0]?.exited === true, 'the shell to exit', 10_000);
        expect(second.manager.list()[0]?.exitCode).toBe(7);
        expect(await second.manager.get('s1')!.plainText()).toContain('second-yes');
    });
}

unix('a newer build starts its own host, and the older one leaves with its last shell', async () => {
    const first = daemon('b1');
    await first.manager.create({ sessionId: 's1', cols: 80, rows: 24, cwd: home, shell: '/bin/sh', args: [] });
    await first.stop('hand over');

    const second = daemon('b2');
    await second.manager.takeOver();
    await second.manager.create({ sessionId: 's2', cols: 80, rows: 24, cwd: home, shell: '/bin/sh', args: [] });
    expect(await sockets()).toHaveLength(2);
    second.manager.write('s1', 'exit\n');
    await waitForAsync(async () => (await sockets()).length === 1, 'the older host to leave', 10_000);
    expect(second.manager.get('s2')?.exited).toBe(false);
});

unix('a daemon that stops for good takes its shells and their host along', async () => {
    const first = daemon();
    const { pid } = await first.manager.create({ sessionId: 's1', cols: 80, rows: 24, cwd: home, shell: '/bin/sh', args: [] });
    await first.stop('end');
    await waitForAsync(async () => (await sockets()).length === 0, 'the host to leave', 10_000);
    expect(() => process.kill(pid, 0)).toThrow();
});

unix('a flood arrives whole and in order', async () => {
    const first = daemon();
    await first.manager.create({ sessionId: 's1', cols: 80, rows: 24, cwd: home, shell: '/bin/sh', args: [] });
    first.manager.write('s1', 'i=0; while [ $i -lt 60000 ]; do echo line-$i; i=$((i+1)); done; echo all-$((1+1))-done\n');
    await screenHas(first.manager, 's1', 'all-2-done');
    const lines = (await first.manager.get('s1')!.plainText()).split('\n').filter((line) => /^line-\d+$/.test(line));
    const last = lines.slice(-5000);
    expect(last).toEqual(Array.from({ length: 5000 }, (_, i) => `line-${55_000 + i}`));
});
