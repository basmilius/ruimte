import { execFile, spawn } from 'node:child_process';
import type { CommandResult, StartedCommand } from './routines.ts';

// How long a stopped command has to end by itself before it is ended for it.
const STOP_GRACE_MS = 5_000;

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

/*
 * Ends the shell and what it started. The command has no process group of its own to signal, since one in its own group
 * would outlive a daemon that a service manager ends. Its processes are frozen while the tree is read: a child started
 * between the reading and the signal would lose its parent and run on, out of reach.
 */
async function endTree(root: number, isOver: () => boolean): Promise<void> {
    if (process.platform === 'win32') {
        await outputOf('taskkill', ['/PID', String(root), '/T', '/F']);

        return;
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

    setTimeout(() => {
        if (!isOver()) {
            signalAll(pids, 'SIGKILL');
        }
    }, STOP_GRACE_MS).unref();
}

/*
 * Runs a routine's command in the person's login shell and keeps what it printed, up to the cap; the
 * rest is cut with a line that says so. Never stopped on a clock: a stuck command keeps its routine
 * busy, so its next run is skipped and says why, until a person stops it.
 */
export function runCommand(cwd: string, command: string, capBytes: number): StartedCommand {
    const { file, args, verbatim } = shellCall(command, process.platform, process.env);
    const child = spawn(file, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: verbatim });
    let over = false;
    const ended = new Promise<CommandResult>((resolve, reject) => {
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
        ended,
        stop: async () => {
            if (child.pid !== undefined && !over) {
                await endTree(child.pid, () => over);
            }
        }
    };
}
