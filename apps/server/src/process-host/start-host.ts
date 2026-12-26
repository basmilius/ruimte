import { closeSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cancellableTimeout } from '@adecore/utils/async';
import { HOST_COMMAND, HOST_READY } from './protocol.ts';

const START_LIMIT_MS = 10_000;

/* What `sun_path` holds, with room for the byte that ends it. A longer path cannot be bound. */
const MAX_SOCKET_PATH = process.platform === 'linux' ? 107 : 103;

export function hostCommand(compiled: boolean, execPath: string, execArgv: readonly string[], sourceDir: string): string[] {
    if (compiled) {
        return [execPath, HOST_COMMAND];
    }

    return [execPath, ...execArgv.filter((argument) => argument.startsWith('--conditions')), join(sourceDir, 'main.ts'), HOST_COMMAND];
}

interface StartHostOptions {
    command: readonly string[];
    /* The host leaves its folder to the person, so it never keeps a disk or a worktree busy. */
    cwd: string;
    logPath: string;
    /* The daemon runs in a systemd unit, which ends everything in its cgroup with it. */
    inUnit: boolean;
}

/*
 * systemd ends a unit by its cgroup, which a process in a session of its own is still in. A scope is
 * a cgroup of its own beside the unit.
 */
function outOfTheUnit(command: readonly string[]): string[] {
    const systemdRun = Bun.which('systemd-run');

    return systemdRun === null ? [...command] : [systemdRun, '--user', '--scope', '--quiet', '--collect', '--', ...command];
}

/* Starts a host in a session of its own, where no signal meant for the daemon reaches it, and resolves once its socket answers. */
export async function startHost(socketPath: string, { command, cwd, logPath, inUnit }: StartHostOptions): Promise<void> {
    if (Buffer.byteLength(socketPath) > MAX_SOCKET_PATH) {
        throw new Error(`the path of its socket is longer than this system takes: ${socketPath}`);
    }

    const log = openSync(logPath, 'a', 0o600);
    let child: Bun.Subprocess<'ignore', 'pipe', number>;

    try {
        child = Bun.spawn([...(inUnit ? outOfTheUnit(command) : command), socketPath], {
            cwd,
            detached: true,
            stdin: 'ignore',
            stdout: 'pipe',
            stderr: log
        });
    } finally {
        closeSync(log);
    }

    child.unref();
    const reader = child.stdout.getReader();
    const { promise: late, resolve: giveUp } = Promise.withResolvers<{ value?: undefined }>();
    const cancel = cancellableTimeout(START_LIMIT_MS, () => giveUp({}));

    try {
        const { value } = await Promise.race([reader.read(), late]);

        if (value === undefined || !new TextDecoder().decode(value).startsWith(HOST_READY)) {
            child.kill('SIGKILL');

            throw new Error(`it did not come up; ${logPath} says why`);
        }
    } finally {
        cancel();
        void reader.cancel().catch(() => undefined);
    }
}

function cgroupOf(pid: number | 'self'): string | null {
    try {
        return readFileSync(`/proc/${pid}/cgroup`, 'utf8');
    } catch {
        return null;
    }
}

/* Whether a host goes on when this daemon ends: only a systemd unit takes one along, when it is in the same cgroup. */
export function outlivesDaemon(pid: number, inUnit: boolean): boolean {
    return !inUnit || cgroupOf(pid) !== cgroupOf('self');
}
