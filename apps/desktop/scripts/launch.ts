import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MACHINE_HEALTH_PATH } from '@ruimte/contracts';
import { DEV_PORT } from '@ruimte/service/runtime';
import { LAUNCHER_PIPE_VARIABLE } from '../src/launcher-pipe';
import { prepareMacDevelopmentApp } from './mac-dev-app';

/*
 * Starts Electron with a clean environment. A terminal inside another Electron app (an IDE, an
 * agent shell) exports ELECTRON_RUN_AS_NODE, which would turn our shell into a plain Node process.
 */
const require = createRequire(import.meta.url);
const electron = require('electron') as string;
const scriptsDirectory = dirname(fileURLToPath(import.meta.url));
const executable = process.platform === 'darwin' ? prepareMacDevelopmentApp(electron, join(scriptsDirectory, '..', 'dist')) : electron;
const env: NodeJS.ProcessEnv = { ...process.env, [LAUNCHER_PIPE_VARIABLE]: '3' };
delete env.ELECTRON_RUN_AS_NODE;

// `bun dev` starts Vite beside this script, and a window that loads before Vite listens stays blank.
await waitForDevServer(process.env.RUIMTE_DEV_URL);
// The built-client run waits out native daemon preparation before opening a window that needs it.
if (process.env.RUIMTE_DEV_WAIT_FOR_DAEMON === '1') {
    await waitForDevServer(`http://127.0.0.1:${process.env.RUIMTE_PORT ?? DEV_PORT}${MACHINE_HEALTH_PATH}`, 50);
}

// The fourth descriptor is a pipe Electron watches: it quits the moment this script is gone, however it went.
const child = spawn(executable, ['.', ...process.argv.slice(2)], { stdio: ['inherit', 'inherit', 'inherit', 'pipe'], env });
// The code is null when a signal ended Electron, which is a crash or a kill.
child.on('exit', (code) => process.exit(code ?? 1));

// Stopping `bun dev` closes the pipe rather than ending this script, so Electron's exit still ends it with Electron's code.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
        child.stdio[3]?.destroy();
    });
}

/**
 * Waits until the dev server answers, for at most two minutes; after that Electron starts anyway and shows why.
 */
async function waitForDevServer(url: string | undefined, pollMs = 250): Promise<void> {
    if (url === undefined) {
        return;
    }
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
        try {
            await fetch(url, { signal: AbortSignal.timeout(2_000) });
            return;
        } catch {
            await sleep(pollMs);
        }
    }
}
