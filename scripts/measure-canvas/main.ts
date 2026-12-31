import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { prepareMacDevelopmentApp } from '@adecore/dev/electron';
import { MeasuredPage, type PanResult, type SwitchResult } from './page.ts';
import { seedProject } from './seed.ts';

/*
 * How long switching between two large canvases takes in the desktop app, and how smoothly one pans:
 * `bun run measure:canvas [label] [built client] [--pan]`, where `--pan` leaves the switches out.
 * It builds the client of this checkout, or takes a build made earlier to compare with, starts a machine and a window of its own on throwaway data, and switches back and forth
 * at two render distances. Each run is kept under its label, and the table shows every run held against the others.
 * It opens a window and takes about two minutes. Nothing in CI runs it, and no number fails it.
 */

const ROOT = join(import.meta.dirname, '..', '..');
const DESKTOP = join(ROOT, 'apps', 'desktop');
const RESULTS = join(ROOT, 'docs', 'reports', 'measure-canvas.json');
const SWITCHES = 5;
const PANS = 3;
const PROJECTS = [
    { tag: 'one', name: 'Canvas one', color: '#2a6cff', seed: 7 },
    { tag: 'two', name: 'Canvas two', color: '#e0b000', seed: 11 }
] as const;
const DISTANCES = ['unlimited', 'standard'] as const;

type Distance = (typeof DISTANCES)[number];

interface Run {
    readonly label: string;
    readonly at: string;
    readonly results?: Record<Distance, SwitchResult>;
    readonly pans?: Record<Distance, PanResult>;
}

const { values: flags, positionals } = parseArgs({ allowPositionals: true, options: { pan: { type: 'boolean', default: false } } });
const label = positionals[0] ?? (await Bun.$`git -C ${ROOT} rev-parse --short HEAD`.text()).trim();
const built = positionals[1];
const work = mkdtempSync(join(tmpdir(), 'ruimte-measure-canvas-'));
const home = join(work, 'home');
const started: Bun.Subprocess[] = [];

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => (typeof address === 'object' && address !== null ? resolve(address.port) : reject(new Error('No free port'))));
        });
    });
}

function start(command: string[], cwd: string, env: Record<string, string> = {}): void {
    started.push(Bun.spawn(command, { cwd, env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'ignore', stderr: Bun.file(join(work, 'errors.log')) }));
}

async function retry<T>(what: string, attempt: () => Promise<T | null>): Promise<T> {
    for (let look = 0; look < 300; look++) {
        const answer = await attempt().catch(() => null);

        if (answer !== null) {
            return answer;
        }

        await Bun.sleep(100);
    }

    throw new Error(`Waited 30 seconds for ${what}`);
}

/* Opens the seeded folders as projects and returns their ids. */
async function openProjects(port: number, folders: readonly string[]): Promise<string[]> {
    const key = readFileSync(join(home, 'local.key'), 'utf8').trim();
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { authorization: `Bearer ${key}` } } as never);
    const ids = new Map<string, string>();

    return await new Promise((resolve, reject) => {
        socket.onerror = () => reject(new Error('The machine refused the connection'));
        socket.onopen = () => folders.forEach((folder) => socket.send(JSON.stringify({ id: folder, type: 'project.open', payload: { folder } })));
        socket.onmessage = (event) => {
            const reply = JSON.parse(String(event.data));

            if (!folders.includes(reply.id)) {
                return;
            }

            if (!reply.ok) {
                reject(new Error(reply.error.message));

                return;
            }

            ids.set(reply.id, reply.result.summary.projectId);

            if (ids.size === folders.length) {
                socket.close();
                resolve(folders.map((folder) => ids.get(folder)!));
            }
        };
    });
}

function medianOf<Result extends { readonly [Key in keyof Result]: number }>(results: readonly Result[]): Result {
    const median = (key: keyof Result): number =>
        Math.round(results.map((result) => result[key]).toSorted((left, right) => left - right)[results.length >> 1]!);

    return Object.fromEntries((Object.keys(results[0]!) as (keyof Result)[]).map((key) => [key, median(key)])) as Result;
}

async function measure(): Promise<Pick<Run, 'results' | 'pans'>> {
    const [machinePort, clientPort, debugPort] = await Promise.all([freePort(), freePort(), freePort()]);
    const client = built === undefined ? join(work, 'client') : resolve(built);
    const origin = `http://localhost:${clientPort}`;
    const folders = PROJECTS.map((project) => join(work, project.tag));

    PROJECTS.forEach((project, i) => seedProject({ ...project, folder: folders[i]!, home }));
    console.log('Building the client and the shell…');
    await Promise.all([
        built === undefined ? Bun.$`bun x vite build --outDir ${client} --emptyOutDir`.cwd(join(ROOT, 'apps', 'client')).quiet() : null,
        Bun.$`bun run build:main`.cwd(DESKTOP).quiet()
    ]);

    // Nothing outside this computer is asked for: no broker, no local network and no address book.
    const machineEnv = { RUIMTE_HOME: home, RUIMTE_DEV_HOME: home };
    // And it leaves the settings of this person's CLIs alone, which also keeps the question about them off the canvas.
    const alone = ['--no-broker', '--no-lan', '--no-stun', '--no-price-fetch', '--no-model-fetch', '--no-hooks'];
    start(['bun', '--conditions=source', 'src/main.ts', '--port', `${machinePort}`, ...alone], join(ROOT, 'apps', 'server'), machineEnv);
    start(['bun', 'x', 'vite', 'preview', '--outDir', client, '--port', `${clientPort}`, '--strictPort'], join(ROOT, 'apps', 'client'), {
        RUIMTE_DAEMON: `ws://localhost:${machinePort}`
    });
    await retry('the client', async () => (await fetch(origin)).ok || null);
    const ids = await retry('the machine', () => openProjects(machinePort, folders));

    const electron = createRequire(join(DESKTOP, 'package.json'))('electron') as string;
    const executable = prepareMacDevelopmentApp({
        electron,
        outputDirectory: join(DESKTOP, 'dist'),
        name: 'Ruimte Dev',
        bundleId: 'app.ruimte.desktop.dev',
        plist: {}
    });
    start(
        [
            executable,
            DESKTOP,
            `--remote-debugging-port=${debugPort}`,
            // The window counts no frames while it is covered by another one, and a throwaway profile has no use for the keychain.
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--use-mock-keychain'
        ],
        DESKTOP,
        { ...machineEnv, RUIMTE_DEV_URL: origin, RUIMTE_DEV_PROFILE: join(work, 'profile'), RUIMTE_PORT: `${machinePort}`, RUIMTE_MACHINE: 'local' }
    );

    const page = await retry('the window', () => MeasuredPage.attach(debugPort, origin));
    const results = {} as Record<Distance, SwitchResult>;
    const pans = {} as Record<Distance, PanResult>;

    const open = (id: string, distance: Distance): Promise<void> => {
        const settings = {
            canvasRenderDistance: distance,
            onboardingSeen: true,
            onboardingIntroSeen: true,
            projectNavigation: 'switcher',
            language: 'en'
        };

        return page.open(`${origin}/?project=${encodeURIComponent(`local:${id}`)}`, { 'ruimte.settings': JSON.stringify(settings) });
    };

    for (const distance of flags.pan ? [] : DISTANCES) {
        // The switcher lists what this window opened before, so it opens both.
        for (const id of ids.toReversed()) {
            await open(id, distance);
        }

        if (distance === 'unlimited') {
            await page.zoomOut();
        }

        const switches: SwitchResult[] = [];

        for (let i = 0; i <= SWITCHES; i++) {
            const [from, to] = i % 2 === 0 ? [PROJECTS[0], PROJECTS[1]] : [PROJECTS[1], PROJECTS[0]];
            const result = await page.switchTo(to.name, from.name);

            // The first one also loads code and fonts, which no later switch does.
            if (i > 0) {
                switches.push(result);
            }
        }

        results[distance] = medianOf(switches);
        console.log(`${distance}: measured ${switches.length} switches`);
    }

    // After every switch, since a pan leaves the camera of the first canvas somewhere else.
    for (const distance of DISTANCES) {
        const passes: PanResult[] = [];

        // Opened anew each time, since a node keeps what it built on an earlier pass.
        for (let i = 0; i < PANS; i++) {
            await open(ids[0]!, distance);
            passes.push(await page.pan());
        }

        pans[distance] = medianOf(passes);
        console.log(`${distance}: measured ${passes.length} pans`);
    }

    page.close();

    return flags.pan ? { pans } : { results, pans };
}

function keep(run: Run): Run[] {
    const file = Bun.file(RESULTS);
    const before = file.size === 0 ? [] : (JSON.parse(readFileSync(RESULTS, 'utf8')) as Run[]);
    const runs = [...before.filter((entry) => entry.label !== run.label), run];
    mkdirSync(join(RESULTS, '..'), { recursive: true });
    writeFileSync(RESULTS, `${JSON.stringify(runs, null, 4)}\n`);

    return runs;
}

try {
    const runs = keep({ label, at: new Date().toISOString(), ...(await measure()) });

    for (const distance of DISTANCES) {
        console.log(`\nSwitching with render distance ${distance}, medians of ${SWITCHES} in milliseconds`);
        console.table(Object.fromEntries(runs.flatMap((run) => (run.results === undefined ? [] : [[run.label, run.results[distance]]]))));
        console.log(`\nPanning with render distance ${distance}, medians of ${PANS} in milliseconds`);
        console.table(Object.fromEntries(runs.flatMap((run) => (run.pans === undefined ? [] : [[run.label, run.pans[distance]]]))));
    }
} catch (error) {
    console.error(error);
    console.error(readFileSync(join(work, 'errors.log'), 'utf8').slice(-2000));
    process.exitCode = 1;
} finally {
    started.forEach((child) => child.kill());
    await Promise.all(started.map((child) => child.exited));
    rmSync(work, { recursive: true, force: true });
}
