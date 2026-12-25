import { createServer } from 'node:net';
import type { HomeHolder } from '../disk/home-lock.ts';
import { homeInUseMessage, isAddressInUse, portInUseMessage, type RunningMachine } from './fatal.ts';

export interface StartDeps {
    portTaken(host: string, port: number): Promise<boolean>;
    askRunningMachine(port: number): Promise<RunningMachine | null>;

    /* Takes the home for this process; answers who has it when that is another one. */
    holdHome(): HomeHolder | null;

    wait(ms: number): Promise<void>;

    /* Everything that touches the stores or the CLIs' hooks happens in here, once the home is held. */
    start(): Promise<void>;

    err(line: string): void;
}

const HOME_RETRY_MS = 100;
// Five seconds for a daemon that let go of its port and is still on its way out, as in a restart.
const HOME_RETRIES = 50;

/* Who keeps this process out of the home, or null once it is ours. Only a holder that does not answer on its port is waited for. */
async function homeTakenBy(deps: StartDeps): Promise<{ holder: HomeHolder; running: RunningMachine | null } | null> {
    let holder = deps.holdHome();

    if (holder === null) {
        return null;
    }

    const running = holder.port === null ? null : await deps.askRunningMachine(holder.port);

    if (running !== null) {
        return { holder, running };
    }

    for (let i = 0; i < HOME_RETRIES; i++) {
        await deps.wait(HOME_RETRY_MS);
        holder = deps.holdHome();

        if (holder === null) {
            return null;
        }
    }

    return { holder, running: null };
}

/**
 * Starts the machine unless its port or its home is taken. The port is looked at first, so a second
 * start leaves no trace in a home it shares with the first; the listen error is still caught for
 * the port taken in between. Answers the exit code of a refusal, or null once the machine runs.
 */
export async function startMachine(address: { host: string; port: number; home: string }, deps: StartDeps): Promise<number | null> {
    const refuse = async (): Promise<number> => {
        deps.err(portInUseMessage(address.port, await deps.askRunningMachine(address.port)));
        return 1;
    };
    // Port 0 asks for any free port, which nothing can have taken.
    if (address.port !== 0 && (await deps.portTaken(address.host, address.port))) {
        return refuse();
    }

    const taken = await homeTakenBy(deps);

    if (taken !== null) {
        deps.err(homeInUseMessage(address.home, taken.holder, taken.running));
        return 1;
    }

    try {
        await deps.start();
        return null;
    } catch (e) {
        if (!isAddressInUse(e)) {
            throw e;
        }
        return refuse();
    }
}

/** Whether listening on the address fails because something already does; any other failure is left for the daemon's own listen to report. */
export function portTaken(host: string, port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const probe = createServer();
        probe.once('error', (e) => resolve(isAddressInUse(e)));
        probe.listen({ host, port, exclusive: true }, () => probe.close(() => resolve(false)));
    });
}
