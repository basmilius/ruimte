import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { bestEffort } from '../best-effort.ts';
import { StepProblem } from './page-driver.ts';

/*
 * The first start after a boot reads all of a browser from disk, which took Firefox over 20 seconds on a slow machine.
 * Under `CALL_BUDGET_MS`, so the call that started it still says why it failed.
 */
const START_LIMIT_MS = 40_000;

/* How a browser is told its profile, which is also how one that was left behind is found. */
const PROFILE_ARGS = ['--user-data-dir=', '--profile '];

/*
 * Waits for the end of its stdin, which comes when the daemon closes it and also when the daemon was
 * killed, and then ends the browser's process group and removes the profile. A browser does not reliably
 * end by itself when its pipe closes. The system takes a moment to end what it was told to kill, and a helper
 * may write once more until then, so this goes on until the group is empty and the profile was removed after that.
 * `kill -s KILL` and not `kill -KILL`: after that, the `sh` of Debian and Ubuntu takes `--` for a process id.
 */
const WATCHDOG = `cat >/dev/null
kill -s KILL -- "-$1" 2>/dev/null
for try in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    kill -s 0 -- "-$1" 2>/dev/null
    empty=$?
    rm -rf -- "$2" 2>/dev/null
    [ "$empty" -ne 0 ] && [ ! -e "$2" ] && exit 0
    sleep 0.05
done`;

export interface RunningBrowser<T> {
    connection: T;
    /* Ends the browser and removes its profile. */
    stop(): Promise<void>;
}

interface StartOptions<T> {
    /* What a person calls it, for the words of a start that failed. */
    name: string;
    path: string;
    args: readonly string[];
    env?: Readonly<Record<string, string>>;
    stdio: StdioOptions;
    profile: string;
    /* Fills the profile before the browser reads it. */
    prepare(): Promise<void>;
    /* Resolves once the browser answers. */
    connect(child: ChildProcess): Promise<T>;
    /* The process ended without being asked to, after it had started. */
    crashed(): void;
    signal: AbortSignal;
}

function gone(child: ChildProcess): Promise<void> {
    if (child.exitCode !== null || child.signalCode !== null) {
        return Promise.resolve();
    }
    return new Promise((resolve) => child.once('exit', () => resolve()));
}

function removeProfile(profile: string): Promise<void> {
    return bestEffort('rm', rm(profile, { recursive: true, force: true, maxRetries: 5 }));
}

/* What ends the browser when the daemon is gone. Windows has no shell for it, so there the browser stays. */
function startWatchdog(group: number, profile: string): ChildProcess | null {
    return process.platform === 'win32'
        ? null
        : spawn('/bin/sh', ['-c', WATCHDOG, 'browser-watchdog', `${group}`, profile], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
}

/* Starts a browser in a process group of its own, which ends and takes its profile along however the daemon goes. */
export async function startBrowser<T extends { close(): void }>(options: StartOptions<T>): Promise<RunningBrowser<T>> {
    const { name, path, args, env, stdio, profile, prepare, connect, crashed, signal } = options;
    await prepare();
    if (signal.aborted) {
        await removeProfile(profile);
        throw new StepProblem('browser-failed', `The session ended before ${name} started`);
    }
    const child = spawn(path, args, {
        stdio,
        ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
        // A group of its own, so its helpers end with it.
        detached: process.platform !== 'win32',
        windowsHide: true
    });
    const failed = new Promise<never>((_resolve, reject) => {
        child.once('error', () => reject(new StepProblem('browser-failed', `${name} did not start`)));
        child.once('exit', () => reject(new StepProblem('browser-failed', `${name} ended while it started`)));
    });
    const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new StepProblem('browser-failed', `The session ended while ${name} started`)), { once: true });
    });
    // Only the race below reads them, and they settle again when the browser ends much later.
    failed.catch(() => undefined);
    aborted.catch(() => undefined);
    if (child.pid === undefined) {
        // A program that cannot run, such as one an update has half replaced. It never exits, since it never was a process.
        await removeProfile(profile);
        throw new StepProblem('browser-failed', `${name} did not start`);
    }
    const watchdog = startWatchdog(child.pid, profile);
    watchdog?.on('error', () => undefined);
    let connection: T | null = null;
    let stopped: Promise<void> | null = null;

    const stop = (): Promise<void> => {
        stopped ??= (async () => {
            connection?.close();
            if (watchdog === null) {
                child.kill();
                await gone(child);
                await removeProfile(profile);
                return;
            }
            watchdog.stdin?.end();
            await gone(watchdog);
        })();
        return stopped;
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new StepProblem('browser-failed', `${name} did not answer within ${START_LIMIT_MS / 1000} s`)), START_LIMIT_MS);
    });
    const connecting = connect(child);
    connecting.catch(() => undefined);
    try {
        connection = await Promise.race([connecting, failed, aborted, late]);
    } catch (e) {
        await stop();
        throw e instanceof StepProblem ? e : new StepProblem('browser-failed', `${name} did not start`);
    } finally {
        clearTimeout(timer);
    }
    child.once('exit', () => {
        if (stopped === null) {
            void stop();
            crashed();
        }
    });
    return { connection, stop };
}

/* Ends the browsers whose profile sits in this folder. Only a daemon that was killed together with its watchdogs leaves one. */
export async function clearLeftovers(folder: string): Promise<void> {
    const left = await readdir(folder).catch(() => []);
    if (left.length === 0) {
        return;
    }
    if (process.platform !== 'win32') {
        const listing = Bun.spawn(['ps', '-axo', 'pid=,command='], { stdout: 'pipe', stderr: 'ignore' });
        for (const line of (await new Response(listing.stdout).text()).split('\n')) {
            const pid = Number(/^\s*(\d+)\s/.exec(line)?.[1]);
            if (PROFILE_ARGS.some((arg) => line.includes(`${arg}${folder}/`)) && Number.isInteger(pid)) {
                try {
                    process.kill(pid, 'SIGKILL');
                } catch {
                    // It ended between the listing and the signal.
                }
            }
        }
    }
    await Promise.all(left.map((name) => removeProfile(join(folder, name))));
}
