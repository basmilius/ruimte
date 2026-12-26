import { HealthResultSchema, MACHINE_HEALTH_PATH, type BuildIdentity } from '@ruimte/contracts';

export interface MachineHealth extends BuildIdentity {
    /* Whether launchd, systemd or the Task Scheduler started it; null for a daemon from before `/health` said so. */
    service: boolean | null;
    /* Whether the daemon holds the port but is still wiring itself: it is this machine, and it answers no request yet. */
    starting: boolean;
}

export interface HealthProbeOptions {
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    /* How long one ask may take, so a daemon that hangs is no answer rather than a wait that never ends. */
    timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 1000;

/* Long enough for a daemon that is snapshotting its sessions on the way out of a restart. */
const DEFAULT_WAIT_MS = 20_000;

/* A first start on a slow disk, or under a virus scanner that reads the whole binary, takes longer than that. */
const STARTING_WAIT_MS = 60_000;

const POLL_MS = 25;

/*
 * Whether a Ruimte daemon answers on the port of this computer, and which; null for no answer or for another program.
 * A daemon that still boots answers with `starting`, which is a Ruimte machine and not an answer to wait on yet.
 */
export async function probeHealth(port: number, options: HealthProbeOptions = {}): Promise<MachineHealth | null> {
    const answer = await askHealth(port, options);

    return answer === 'timed-out' ? null : answer;
}

/* Tells a port that takes the connection and stays silent, as a daemon with a stuck event loop does, from one nobody holds. */
async function askHealth(port: number, options: HealthProbeOptions): Promise<MachineHealth | 'timed-out' | null> {
    const ask = options.fetch ?? fetch;
    try {
        const response = await ask(`http://127.0.0.1:${port}${MACHINE_HEALTH_PATH}`, { signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS) });
        const parsed = HealthResultSchema.safeParse(await response.json());
        if (!parsed.success) {
            return null;
        }
        return {
            version: parsed.data.version,
            build: parsed.data.build ?? null,
            service: parsed.data.service ?? null,
            starting: parsed.data.starting === true
        };
    } catch (e) {
        return e instanceof DOMException && e.name === 'TimeoutError' ? 'timed-out' : null;
    }
}

export interface HealthWaitOptions extends HealthProbeOptions {
    within?: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

/*
 * Resolves once the port answers with a health `accept` takes, one that finished starting; rejects when it does not
 * within the time. A daemon that says it is starting gets longer, since it holds the port and is on its way, also while
 * an ask times out. A refused connection means it ended, and brings the shorter time back.
 */
export async function waitForHealth(port: number, accept: (health: MachineHealth) => boolean, options: HealthWaitOptions = {}): Promise<void> {
    const { now, sleep } = clockOf(options);
    const within = options.within ?? DEFAULT_WAIT_MS;
    const startedAt = now();
    let last: MachineHealth | null = null;

    while (now() - startedAt < (last?.starting === true ? Math.max(within, STARTING_WAIT_MS) : within)) {
        const answer = await askHealth(port, options);

        if (answer !== 'timed-out') {
            last = answer;

            if (last !== null && !last.starting && accept(last)) {
                return;
            }
        }

        await sleep(POLL_MS);
    }

    throw new Error(`The background service did not come up: ${lastSeen(last)}`);
}

function lastSeen(health: MachineHealth | null): string {
    if (health === null) {
        return 'nothing answered';
    }

    return health.starting ? 'it was still starting' : 'another version answered';
}

/* Asks the port, and while a Ruimte daemon on it is still starting asks again until it is done or the time is up; then the last answer. */
export async function settledHealth(port: number, options: HealthWaitOptions = {}): Promise<MachineHealth | null> {
    const { now, sleep } = clockOf(options);
    const deadline = now() + (options.within ?? DEFAULT_WAIT_MS);
    let health = await probeHealth(port, options);
    while (health?.starting === true && now() < deadline) {
        await sleep(POLL_MS);
        const answer = await askHealth(port, options);

        if (answer !== 'timed-out') {
            health = answer;
        }
    }

    return health;
}

function clockOf(options: HealthWaitOptions): Required<Pick<HealthWaitOptions, 'now' | 'sleep'>> {
    return {
        now: options.now ?? Date.now,
        sleep: options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    };
}
