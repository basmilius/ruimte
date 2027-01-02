import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { probeHealth, waitForHealth } from '@ruimte/service/health';
import { localKeyPath } from '@ruimte/service/home';
import { openDaemonLog } from '../daemon-log';
import { proveDaemon, type DaemonPort } from '../daemon-proof';
import { electron } from '../electron';
import { createHostMachine, hostNeeded, type HostChild, type HostMachine } from '../host-machine';
import { askLoginShellPath, fileLoginPathCache, loadLoginPath } from '../login-path';
import type { DesktopIpc } from './ipc';
import { daemonCommand } from './service';

const { app } = electron;

interface HostOptions {
    port: number;
    /* The host's own home, under `userData`, never a machine's of mode `local`. */
    home: string;
    repoRoot: string;
}

async function readText(path: string): Promise<string | null> {
    try {
        return await readFile(path, 'utf8');
    } catch {
        return null;
    }
}

/*
 * The quiet machine of machine mode `none` and its two channels. The page gets its secret only once the daemon on the
 * port proved it holds it, as for the machine of mode `local`.
 */
export function installHost(ipc: DesktopIpc, options: HostOptions): HostMachine {
    const { port, home } = options;
    const readSecret = async (): Promise<string | null> => (await readText(localKeyPath(home)))?.trim() || null;
    const daemonPort: DaemonPort = { port, readSecret, fetch: (url, init) => fetch(url, init), nonce: () => randomBytes(32).toString('base64url') };
    // The login shell's PATH for a packaged app, on which the programs a machine source describes are found.
    let loginPath: string | null = null;

    const spawnHost = (): HostChild => {
        const target = daemonCommand(options.repoRoot, ['--host-role', '--port', String(port)]);
        const env = { ...process.env, RUIMTE_HOME: home, RUIMTE_LAUNCHED_BY: 'desktop', ...(loginPath === null ? {} : { PATH: loginPath }) };
        // A packaged app has no terminal, so what the host says goes to a log of its own.
        const log = app.isPackaged ? openDaemonLog(join(app.getPath('logs'), 'host-machine.log')) : null;
        let child: ReturnType<typeof spawn>;

        try {
            child = spawn(target.command, target.args, { stdio: log === null ? 'inherit' : ['ignore', log.fd, log.fd], env, windowsHide: true });
        } finally {
            if (log !== null) {
                closeSync(log.fd);
            }
        }

        const exited = new Promise<void>((resolve) => {
            child.once('exit', () => resolve());
            child.once('error', () => resolve());
        });

        return { kill: () => void child.kill('SIGTERM'), exited };
    };

    const host = createHostMachine({
        port,
        prepare: async () => {
            if (app.isPackaged && loginPath === null) {
                const cache = fileLoginPathCache(join(app.getPath('userData'), 'login-path.json'));

                loginPath = (await loadLoginPath(cache, () => askLoginShellPath(process.env.SHELL, process.platform))).path;
            }
        },
        spawn: spawnHost,
        waitForHealth: () => waitForHealth(port, () => true, { within: 60_000 }),
        answers: async () => (await probeHealth(port)) !== null,
        provenSecret: async () => ((await proveDaemon(daemonPort)) ? readSecret() : null),
        needed: () => hostNeeded(home, readText)
    });

    ipc.handle('host:connection', () => host.connection());
    ipc.handle('host:start', () => host.start());

    return host;
}
