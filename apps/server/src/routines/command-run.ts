import { execFile, spawn } from 'node:child_process';
import type { CommandResult, StartedCommand } from './routines.ts';

// How long a stopped command has to end by itself before it is ended for it.
const STOP_GRACE_MS = 5_000;

const STOP_CHECK_MS = 50;

/*
 * What starts a command through the person's shell. `cmd /s` takes off one outer pair of quotes and reads the rest as it
 * stands, while the usual quoting of an argument on Windows would escape the quotes inside the command.
 */
export function shellCall(command: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): { file: string; args: string[]; verbatim: boolean } {
    return platform === 'win32'
        ? { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${command}"`], verbatim: true }
        : { file: env.SHELL ?? '/bin/sh', args: ['-lc', command], verbatim: false };
}

/* A process and everything under it, from what `ps -A -o pid=,ppid=` prints. */
export function treeUnder(table: string, root: number): number[] {
    const children = new Map<number, number[]>();

    for (const line of table.split('\n')) {
        const [pid, parent] = line.trim().split(/\s+/).map(Number);

        if (pid !== undefined && parent !== undefined && pid !== parent) {
            children.set(parent, [...(children.get(parent) ?? []), pid]);
        }
    }

    const found = [root];

    // The list grows while it is walked, a level at a time.
    for (const pid of found) {
        found.push(...(children.get(pid) ?? []));
    }

    return found;
}

function outputOf(file: string, args: string[]): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(file, args, { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)));
    });
}

function signalAll(pids: Iterable<number>, signal: NodeJS.Signals): void {
    for (const pid of pids) {
        try {
            process.kill(pid, signal);
        } catch {
            // Gone since the process table was read.
        }
    }
}

function isAlive(pid: number): boolean {
    try {
        process.kill(pid, 0);

        return true;
    } catch {
        return false;
    }
}

/* The ones that still run once all had this long to end. Looked at often, since the system may give the number of one that ended to another process. */
async function leftAfter(pids: readonly number[], ms: number): Promise<number[]> {
    let left = pids.filter(isAlive);

    for (let waited = 0; left.length > 0 && waited < ms; waited += STOP_CHECK_MS) {
        await new Promise<void>((resolve) => setTimeout(resolve, STOP_CHECK_MS).unref());
        left = left.filter(isAlive);
    }

    return left;
}

/* Ends the ones that outlast the grace. Waits for those too, but never for ever, since one that nobody cleans up after keeps its number. */
async function endAfter(pids: readonly number[], graceMs: number): Promise<void> {
    const left = await leftAfter(pids, graceMs);

    signalAll(left, 'SIGKILL');
    await leftAfter(left, graceMs);
}

/*
 * Ends the shell and what it started. The command has no process group of its own to signal, since one in its own group
 * would outlive a daemon that a service manager ends. Its processes are frozen while the tree is read: a child started
 * between the reading and the signal would lose its parent and run on, out of reach. Resolves once they are told, with
 * `gone` for when none is left. Windows has no gentle way to end a process without a window, so there they end at once.
 */
async function endTree(root: number, graceMs: number): Promise<{ gone: Promise<void> }> {
    if (process.platform === 'win32') {
        try {
            await outputOf('taskkill', ['/PID', String(root), '/T', '/F']);
        } catch (e) {
            // It refuses a process that ended just before.
            if (isAlive(root)) {
                throw e;
            }
        }

        return { gone: Promise.resolve() };
    }

    const pids = new Set<number>();
    let fresh = [root];

    try {
        while (fresh.length > 0) {
            signalAll(fresh, 'SIGSTOP');
            fresh.forEach((pid) => pids.add(pid));
            const table = await outputOf('ps', ['-A', '-o', 'pid=,ppid=']);
            fresh = treeUnder(table, root).filter((pid) => !pids.has(pid));
        }
    } finally {
        signalAll(pids, 'SIGTERM');
        signalAll(pids, 'SIGCONT');
    }

    return { gone: endAfter([...pids], graceMs) };
}

/*
 * Runs a routine's command in the person's login shell and keeps what it printed, up to the cap; the
 * rest is cut with a line that says so. Never stopped on a clock: a stuck command keeps its routine
 * busy, so its next run is skipped and says why, until a person stops it.
 */
export function runCommand(cwd: string, command: string, capBytes: number, graceMs = STOP_GRACE_MS): StartedCommand {
    const { file, args, verbatim } = shellCall(command, process.platform, process.env);
    const child = spawn(file, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: verbatim });
    let over = false;
    let stopping: Promise<{ gone: Promise<void> }> | null = null;
    const closed = new Promise<CommandResult>((resolve, reject) => {
        const pieces: Buffer[] = [];
        let size = 0;
        let cut = false;
        const take = (chunk: Buffer): void => {
            if (size >= capBytes) {
                cut = true;
                return;
            }
            const room = capBytes - size;
            pieces.push(chunk.byteLength > room ? chunk.subarray(0, room) : chunk);
            size += Math.min(room, chunk.byteLength);
            cut ||= chunk.byteLength > room;
        };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        child.on('error', (error) => {
            over = true;
            reject(error);
        });
        child.on('close', (code, signal) => {
            over = true;

            if (cut) {
                pieces.push(Buffer.from(`\n[Output cut at ${capBytes} bytes]\n`));
            }
            resolve({ exitCode: code ?? (signal === null ? 1 : 128), output: new Uint8Array(Buffer.concat(pieces)) });
        });
    });

    return {
        // What the shell started may outlive it, and the next run never stands beside that.
        ended: closed.then(async (result) => {
            // A stop that failed told the person who asked for it, and the command ended by itself after all.
            await stopping?.then(
                ({ gone }) => gone,
                () => undefined
            );

            return result;
        }),
        stop: async () => {
            if (child.pid !== undefined && !over) {
                stopping ??= endTree(child.pid, graceMs).catch((e: unknown) => {
                    // So another press tries again.
                    stopping = null;

                    throw e;
                });
                await stopping;
            }
        }
    };
}
