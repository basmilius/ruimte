import { homedir } from 'node:os';
import { join } from 'node:path';

/*
 * What every program that talks to a daemon on this computer agrees on: where it listens, where its home
 * is and what its service is called. No dependency beyond `node:`, so a build script or a Vite config can
 * import it. The places that cannot import (`package.json` scripts, the installer's PowerShell) are held to
 * it by `runtime.test.ts`.
 */

/* An installed Ruimte. */
export const DEFAULT_PORT = 4210;

/* A checkout's daemon, so it never meets an installed Ruimte on `DEFAULT_PORT`. */
export const DEV_PORT = 4211;

/* The Vite dev server of the client, beside the daemons instead of Vite's own 5173. */
export const CLIENT_DEV_PORT = 4212;

/* Where the desktop serves extension files under `bun dev`, which Vite proxies to. */
export const EXTENSION_FILES_DEV_PORT = 4213;

/*
 * The quiet machine a desktop app in machine mode `none` runs beside itself (`--host-role`), installed and from a
 * checkout. Clear of every port above and of the door and the external listener beside them (plus 10 and plus 20).
 */
export const HOST_PORT = 4213;
export const DEV_HOST_PORT = 4214;

/* The home of that machine, under the app's own `userData`, so it never meets the state of a machine of mode `local`. */
export const HOST_HOME_FOLDER_NAME = 'host-machine';

/*
 * The loopback ports the desktop's sign-in callback tries in turn. Fixed rather than picked by the system,
 * so a daemon knows them and never opens one on another device.
 */
export const SIGN_IN_PORTS: readonly number[] = [4240, 4241, 4242, 4243];

export const HOME_FOLDER_NAME = '.ruimte';
export const DEV_HOME_FOLDER_NAME = '.ruimte-dev';

/* The service's name in launchd and the Windows Task Scheduler. */
export const SERVICE_LABEL = 'app.ruimte.daemon';

/* The file beside the daemon's binary that holds its build id, which is how an update is seen. */
export const BUILD_FILE = 'ruimte.build';

// Finder must reveal the exact bundle the daemon launches for macOS permissions.
export function computerUseAppPath(location: { resources: string } | { apps: string }): string {
    return 'resources' in location
        ? join(location.resources, '..', 'Helpers', 'Ruimte Computer Use.app')
        : join(location.apps, 'computer-use', 'dist', 'Ruimte Computer Use Dev.app');
}

type Environment = Record<string, string | undefined>;

/* `$RUIMTE_HOME` else `~/.ruimte`; an empty variable is no home, or every path below it would be relative to the working directory. */
export function ruimteHome(env: Environment = process.env, userHome: string = homedir()): string {
    return env.RUIMTE_HOME || join(userHome, HOME_FOLDER_NAME);
}

export function hostRuimteHome(userData: string): string {
    return join(userData, HOST_HOME_FOLDER_NAME);
}

/* A checkout's home, `$RUIMTE_DEV_HOME` else `~/.ruimte-dev`; an empty variable is no home. */
export function devRuimteHome(env: Environment = process.env, userHome: string = homedir()): string {
    return env.RUIMTE_DEV_HOME || join(userHome, DEV_HOME_FOLDER_NAME);
}
