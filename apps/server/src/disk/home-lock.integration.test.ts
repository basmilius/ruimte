import { afterEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { freePort } from '../free-port-test-helpers.ts';
import { killQuietly, processAlive } from '../process-test-helpers.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { holdHome } from './home-lock.ts';

const tempHome = tempHomes('ruimte-home-lock-');
const started: number[] = [];

afterEach(() => {
    for (const pid of started.splice(0)) {
        killQuietly(pid);
    }
});

/* A process that takes the home and starts a child that outlives it, as a daemon does with its helpers. */
async function startHolder(home: string, port: number): Promise<{ pid: number; child: number; exited: Promise<number> }> {
    const script = `
        import { holdHome } from ${JSON.stringify(join(import.meta.dir, 'home-lock.ts'))};
        holdHome(${JSON.stringify(home)}, ${port});
        const child = Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'ignore'], detached: true });
        process.stdout.write(String(child.pid));
        setInterval(() => {}, 1000);
    `;
    const holder = Bun.spawn([process.execPath, '--conditions=source', '-e', script], { stdout: 'pipe', stderr: 'inherit' });
    started.push(holder.pid);
    const { value } = await holder.stdout.getReader().read();
    const child = Number(new TextDecoder().decode(value));
    started.push(child);

    return { pid: holder.pid, child, exited: holder.exited };
}

test('a killed daemon leaves its home free, also while a process it started goes on', async () => {
    const home = await tempHome();
    const holder = await startHolder(home, 4210);

    expect(holdHome(home, 4300)).toEqual({ holder: { pid: holder.pid, port: 4210 } });

    killQuietly(holder.pid);
    await holder.exited;
    const hold = holdHome(home, 4300);

    expect(processAlive(holder.child)).toBe(true);
    expect(hold).toHaveProperty('release');
});

test('a second `ruimte` on another port refuses to start on the home of the first', async () => {
    const home = await tempHome();
    // Answers as a machine does, on the port the holder wrote down.
    const machine = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ ok: true, version: '0.4.0', build: null, service: true }) });

    try {
        const holder = await startHolder(home, machine.port!);
        const second = Bun.spawn([process.execPath, '--conditions=source', join(import.meta.dir, '../main.ts'), '--port', String(await freePort())], {
            env: { ...process.env, FORCE_COLOR: undefined, NO_COLOR: '1', RUIMTE_HOME: home },
            stdout: 'ignore',
            stderr: 'pipe'
        });
        started.push(second.pid);

        expect(await new Response(second.stderr).text()).toStartWith(
            `A Ruimte machine already uses ${home} on port ${machine.port} (process ${holder.pid}, version 0.4.0, as the background service).\n`
        );
        expect(await second.exited).toBe(1);
    } finally {
        await machine.stop(true);
    }
});
