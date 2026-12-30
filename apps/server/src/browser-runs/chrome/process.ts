import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { bestEffort } from '../../best-effort.ts';
import { StepProblem } from '../page-driver.ts';
import { CdpConnection } from './cdp.ts';

const START_LIMIT_MS = 20_000;

/*
 * Waits for the end of its stdin, which comes when the daemon closes it and also when the daemon was
 * killed, and then ends the browser's process group and removes the profile. Chrome does not reliably
 * end by itself when its pipe closes. A helper may write once more while it dies, so removing repeats.
 * `kill -s KILL` and not `kill -KILL`: after that, the `sh` of Debian and Ubuntu takes `--` for a process id.
 */
const WATCHDOG = `cat >/dev/null
kill -s KILL -- "-$1" 2>/dev/null
for try in 1 2 3 4 5 6 7 8 9 10; do
    rm -rf -- "$2" 2>/dev/null && [ ! -e "$2" ] && exit 0
    sleep 0.1
done`;

const FLAGS = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--disable-breakpad',
    // What a new page would fetch by itself before the agent goes anywhere.
    '--disable-features=PreconnectToSearch,Translate,OptimizationHints,MediaRouter',
    '--mute-audio',
    '--hide-scrollbars',
    // An empty profile has nothing to keep in a keychain, and asking for one puts a dialog on the person's screen.
    '--password-store=basic',
    '--use-mock-keychain',
    // Chrome goes to loopback past any proxy unless this takes that rule away.
    '--proxy-bypass-list=<-loopback>',
    // The proxy looks names up; Chrome itself never does, not even ahead of a load.
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
    '--disable-quic',
    // A page that opens a window is taken there itself (`driver.ts`), so no page runs that nobody watches.
    '--block-new-web-contents'
];

export interface ChromeProcess {
    connection: CdpConnection;
    /* Ends the browser and removes its profile. */
    stop(): Promise<void>;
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

/* WebRTC sends UDP, which a SOCKS proxy does not carry; only the profile turns that off in a headless Chrome. */
async function writeProfile(profile: string): Promise<void> {
    await mkdir(join(profile, 'Default'), { recursive: true, mode: 0o700 });
    await writeFile(
        join(profile, 'Default', 'Preferences'),
        JSON.stringify({ webrtc: { ip_handling_policy: 'disable_non_proxied_udp' }, translate: { enabled: false } })
    );
}

/* What ends the browser when the daemon is gone. Windows has no shell for it, so there the browser stays. */
function startWatchdog(group: number, profile: string): ChildProcess | null {
    return process.platform === 'win32'
        ? null
        : spawn('/bin/sh', ['-c', WATCHDOG, 'browser-watchdog', `${group}`, profile], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
}

interface StartOptions {
    path: string;
    profile: string;
    proxyPort: number;
    /* The process ended without being asked to, after it had started. */
    crashed(): void;
    signal: AbortSignal;
}

export async function startChrome({ path, profile, proxyPort, crashed, signal }: StartOptions): Promise<ChromeProcess> {
    await writeProfile(profile);
    if (signal.aborted) {
        await removeProfile(profile);
        throw new StepProblem('browser-failed', 'The session ended before Chrome started');
    }
    const child = spawn(path, [...FLAGS, `--proxy-server=socks5://127.0.0.1:${proxyPort}`, `--user-data-dir=${profile}`, 'about:blank'], {
        stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'],
        // A group of its own, so its helpers end with it.
        detached: process.platform !== 'win32',
        windowsHide: true
    });
    const failed = new Promise<never>((_resolve, reject) => {
        child.once('error', () => reject(new StepProblem('browser-failed', 'Chrome did not start')));
        child.once('exit', () => reject(new StepProblem('browser-failed', 'Chrome ended while it started')));
    });
    const aborted = new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new StepProblem('browser-failed', 'The session ended while Chrome started')), { once: true });
    });
    // Only the race below reads them, and they settle again when the browser ends much later.
    failed.catch(() => undefined);
    aborted.catch(() => undefined);
    if (child.pid === undefined) {
        // A program that cannot run, such as one an update has half replaced. It never exits, since it never was a process.
        await removeProfile(profile);
        throw new StepProblem('browser-failed', 'Chrome did not start');
    }
    const watchdog = startWatchdog(child.pid, profile);
    watchdog?.on('error', () => undefined);
    const connection = new CdpConnection(child.stdio[3] as Writable, child.stdio[4] as Readable);
    let stopped: Promise<void> | null = null;

    const stop = (): Promise<void> => {
        stopped ??= (async () => {
            connection.close();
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
        timer = setTimeout(() => reject(new StepProblem('browser-failed', `Chrome did not answer within ${START_LIMIT_MS / 1000} s`)), START_LIMIT_MS);
    });
    try {
        await Promise.race([connection.send('Browser.getVersion'), failed, aborted, late]);
    } catch (e) {
        await stop();
        throw e;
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
export async function clearChromeLeftovers(folder: string): Promise<void> {
    const left = await readdir(folder).catch(() => []);
    if (left.length === 0) {
        return;
    }
    if (process.platform !== 'win32') {
        const listing = Bun.spawn(['ps', '-axo', 'pid=,command='], { stdout: 'pipe', stderr: 'ignore' });
        for (const line of (await new Response(listing.stdout).text()).split('\n')) {
            const pid = Number(/^\s*(\d+)\s/.exec(line)?.[1]);
            if (line.includes(`--user-data-dir=${folder}/`) && Number.isInteger(pid)) {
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
