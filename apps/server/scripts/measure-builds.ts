import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

/*
 * Compares compiled daemons at rest: the time until the port answers, then memory and CPU over a quiet
 * stretch. Each gets a port and an empty home of its own, and all run at once, so they see the same machine.
 *
 *   bun scripts/measure-builds.ts --seconds 30 jit=dist/jit/ruimte aot=dist/aot/ruimte
 */
const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: {
        seconds: { type: 'string', default: '30' },
        starts: { type: 'string', default: '5' },
        port: { type: 'string', default: '4391' }
    },
    allowPositionals: true,
    strict: true
});

const seconds = Number(values.seconds);
const starts = Number(values.starts);
const START_LIMIT_MS = 20_000;
const QUIET_FLAGS = ['--no-hooks', '--no-broker', '--no-lan', '--no-price-fetch', '--no-model-fetch'];

interface Usage {
    rssMiB: number;
    footprintMiB: number | null;
    cpuSeconds: number;
}

interface Started {
    readyMs: number;
    pid: number;
    stop(): Promise<void>;
}

function read(command: string[]): string {
    return Bun.spawnSync(command, { stdout: 'pipe', stderr: 'ignore' }).stdout.toString();
}

/* `ps` prints CPU time as `[[dd-]hh:]mm:ss.cc`. */
function cpuSeconds(text: string): number {
    const [clock = '', days = '0'] = text.trim().split('-').reverse();

    return clock.split(':').reduce((total, part) => total * 60 + Number(part), 0) + Number(days) * 86_400;
}

function usage(pid: number): Usage {
    const [rss = '0', time = '0'] = read(['ps', '-o', 'rss=,time=', '-p', String(pid)])
        .trim()
        .split(/\s+/);
    const footprint = process.platform === 'darwin' ? /Footprint: ([\d.]+) (KB|MB|GB)/i.exec(read(['footprint', String(pid)])) : null;
    const unit = { KB: 1 / 1024, MB: 1, GB: 1024 }[footprint?.[2] ?? 'MB'] ?? 1;

    return { rssMiB: Number(rss) / 1024, footprintMiB: footprint === null ? null : Number(footprint[1]) * unit, cpuSeconds: cpuSeconds(time) };
}

async function start(binary: string, port: number): Promise<Started> {
    const home = await mkdtemp(join(tmpdir(), 'ruimte-measure-'));
    const startedAt = performance.now();
    const child = Bun.spawn([binary, '--port', String(port), ...QUIET_FLAGS], {
        env: { ...process.env, RUIMTE_HOME: home },
        stdin: 'ignore',
        stdout: 'ignore',
        stderr: 'ignore'
    });

    while (
        !(await fetch(`http://127.0.0.1:${port}/health`).then(
            (response) => response.ok,
            () => false
        ))
    ) {
        if (child.exitCode !== null || performance.now() - startedAt > START_LIMIT_MS) {
            child.kill();
            throw new Error(`${binary} did not answer on ${port} (exit ${child.exitCode})`);
        }

        await Bun.sleep(5);
    }

    return {
        readyMs: performance.now() - startedAt,
        pid: child.pid,
        stop: async () => {
            child.kill();
            await child.exited;
            await rm(home, { recursive: true, force: true });
        }
    };
}

function median(numbers: number[]): number {
    return [...numbers].sort((left, right) => left - right)[Math.floor(numbers.length / 2)] ?? 0;
}

const builds = positionals.map((entry, index) => {
    const [name = '', path = ''] = entry.split('=');

    return { name, binary: resolve(path), port: Number(values.port) + index };
});

const rows = await Promise.all(
    builds.map(async ({ name, binary, port }) => {
        const ready: number[] = [];

        // The first start reads the binary from disk and has macOS check it, so it is left out.
        for (let i = 0; i <= starts; i++) {
            const run = await start(binary, port);

            if (i > 0) {
                ready.push(run.readyMs);
            }

            if (i < starts) {
                await run.stop();
                continue;
            }

            const before = usage(run.pid);
            await Bun.sleep(seconds * 1000);
            const after = usage(run.pid);
            await run.stop();

            return {
                build: name,
                'binary MB': (Bun.file(binary).size / 1e6).toFixed(1),
                'ready ms': median(ready).toFixed(0),
                'rss MiB': after.rssMiB.toFixed(0),
                'footprint MiB': after.footprintMiB?.toFixed(0) ?? 'n/a',
                'idle CPU %': (((after.cpuSeconds - before.cpuSeconds) / seconds) * 100).toFixed(2),
                'CPU s in total': after.cpuSeconds.toFixed(2)
            };
        }

        throw new Error('--starts must be 0 or more');
    })
);

console.table(rows);
