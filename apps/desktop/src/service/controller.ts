import { definitionRunsProgram, type ServiceManager } from '@adecore/service';
import { asError } from '@adecore/utils/errors';
import { endsOnRestart, isIdle, type BuildIdentity, type MachineWork } from '@ruimte/contracts';
import type { DaemonCrash, DaemonOwner, PendingRestart, ServiceSupport, ShellServiceState } from '@ruimte/desktop-bridge';
import type { MachineHealth } from '@ruimte/service/health';
import type { HomeHolder } from '@ruimte/service/home';
import type { ShellProblem } from '../telemetry';
import { serviceOwnership } from './ownership';
import type { KeepRunningSetting } from './settings';

/* What answers the port: nothing, a Ruimte daemon that holds it and has not finished wiring itself, or one that is ready. */
export type ProbedPort = { kind: 'free' } | { kind: 'starting' } | { kind: 'ready'; build: BuildIdentity };

/* The port as the daemon's `/health` tells it, or free when nothing answered. */
export function probedPortOf(health: MachineHealth | null): ProbedPort {
    if (health === null) {
        return { kind: 'free' };
    }

    return health.starting ? { kind: 'starting' } : { kind: 'ready', build: { version: health.version, build: health.build } };
}

export interface ServiceControllerDeps {
    support: ServiceSupport;
    /* Null wherever `support` is not `supported`, so nothing below can reach a service manager there. */
    manager: ServiceManager | null;
    setting: KeepRunningSetting;
    /* The plist or unit for this app, installed only when it differs from the one on disk. */
    definition(): string;
    /* Makes what the service needs beside its definition, on every start: launchd opens the log but makes no folder for it, and a job whose log cannot open never starts. */
    prepare(): void;
    /* What a service of `ruimte service install` runs, which the app leaves as it finds it. */
    commandLineProgram: string;
    /* The home this installation gives its daemon; a definition with another home is not the app's to touch. */
    ruimteHome: string;
    expected: BuildIdentity;
    /* One ask of `/health`. */
    probe(): Promise<ProbedPort>;
    /* Asks `/health` again while a daemon is starting, until it is ready, gone or the time ran out; `starting` only in the last case. */
    settle(): Promise<ProbedPort>;
    /* One ask of `/machine/work` with the local secret; null when the daemon cannot say or did not prove it holds the secret. */
    work(): Promise<MachineWork | null>;
    /* Whether what answers the port proves it holds the local secret, which an earlier build cannot. */
    verify(): Promise<boolean>;
    /* The machine of this home that runs on another port, which keeps a new one from starting; null when there is none. */
    elsewhere(): Promise<HomeHolder | null>;
    /* Asks the person before an earlier build that cannot prove itself is restarted; false means quit instead. */
    askRestart(): Promise<boolean>;
    waitForHealth(accept: (health: BuildIdentity) => boolean): Promise<void>;
    /* Starts the app's own daemon; `onExit` runs once it ended, whoever ended it. */
    spawnDaemon(onExit: () => void): void;
    killDaemon(): void;
    /* Before a restart ends a daemon: it hears that another one follows, or saves first where ending a process writes nothing. */
    settleDaemon(): Promise<void>;
    now(): number;
    after(ms: number, run: () => void): void;
    /* Every window hears what changed without being asked, such as the app's own daemon ending. */
    publish(state: ShellServiceState): void;
    /* A crash report for what should not happen: the service failing this installation, or its own daemon that does not come up or is given up on. */
    report(problem: ShellProblem): void;
}

export interface ServiceController {
    state(): ShellServiceState;
    /*
     * Brings a daemon up behind the port: the service, or the app's own. Rejects when none comes up or
     * what answers cannot prove it holds the local secret, and is false when the person chose to quit.
     */
    start(): Promise<boolean>;
    /* The running service stays in place, so toggling background use does not end its sessions. */
    setKeepRunning(keepRunning: boolean): ShellServiceState;
    survivesQuit(stopMachine: boolean): boolean;
    /* A quit keeps the shell alive until an in-flight restart can leave the service running. `stopMachine` ends it instead. */
    quit(stopMachine: boolean): Promise<void>;
    enableLinger(): ShellServiceState;
    /* "Restart now": the service moves onto the binary in this bundle, ending what runs on it. */
    restartNow(): Promise<ShellServiceState>;
    /* "When idle": the old daemon stays until a `refresh` finds nothing running on it. */
    restartWhenIdle(): ShellServiceState;
    /*
     * Asks the port again: drops a pending restart once the new build answers, and restarts onto the
     * new build or a changed definition once nothing runs, the build only after "When idle".
     */
    refresh(): Promise<ShellServiceState>;
    unsettled(): boolean;
}

function foreignService(path: string): string {
    return `Another Ruimte made the background service in ${path}, or you did. Remove that file to let this Ruimte run in the background.`;
}

const UNPROVEN =
    'Something else is using the port of this machine, so Ruimte does not connect to it. If you started an earlier Ruimte from a terminal, stop or update it and open Ruimte again.';

const STILL_STARTING = 'This machine is still starting. Open Ruimte again in a moment.';

/* No failure of the app: the person started a machine on this home themselves, and only they can stop it. */
export class HomeInUseError extends Error {
    constructor(holder: HomeHolder) {
        super(
            `Another Ruimte already uses the data of this machine, on port ${holder.port}${holder.pid === null ? '' : ` (process ${holder.pid})`}. Stop it and open Ruimte again.`
        );
    }
}

/* How often in a row a daemon that ends within a minute of its start is started again. */
const RESPAWNS = 5;
const STAYED_UP_MS = 60_000;
const FIRST_PAUSE_MS = 1000;

/* What a start does with what answers the port. A decision that needs the service carries it, so none reaches it without one. */
type StartDecision =
    | { kind: 'still-starting' }
    | { kind: 'spawn' }
    | { kind: 'attach-external' }
    | { kind: 'attach'; service: ServiceManager }
    | { kind: 'start-service'; service: ServiceManager }
    | { kind: 'restart-service'; service: ServiceManager };

/* Build ids distinguish compiles of the same version; an unstamped daemon cannot match a stamped bundle. */
function sameBuild(running: BuildIdentity, expected: BuildIdentity): boolean {
    return expected.build !== null ? running.build === expected.build : running.version === expected.version;
}

/* Unknown work must wait too: a silent restart could end a terminal or agent. */
function decideRestart(work: MachineWork | null): 'restart' | 'ask' {
    return work !== null && isIdle(endsOnRestart(work)) ? 'restart' : 'ask';
}

/* `service` is null when the start uses no service of the app's. */
function decideStart(port: ProbedPort, expected: BuildIdentity, service: ServiceManager | null): StartDecision {
    switch (port.kind) {
        case 'free':
            return service === null ? { kind: 'spawn' } : { kind: 'start-service', service };
        case 'starting':
            // A Ruimte that still wires itself holds the port: a second daemon would fight it, and it cannot show the proof yet.
            return { kind: 'still-starting' };
        case 'ready':
            if (service === null) {
                return { kind: 'attach-external' };
            }

            return sameBuild(port.build, expected) ? { kind: 'attach', service } : { kind: 'restart-service', service };
    }
}

export function createServiceController(deps: ServiceControllerDeps): ServiceController {
    let owner: DaemonOwner | null = null;
    let failure: string | null = null;
    // Apart from `failure`, which may say why the service does not run: this one ends once the app's own daemon is up again.
    let respawnFailure: string | null = null;
    let pendingRestart: PendingRestart | null = null;
    let refreshing: Promise<ShellServiceState> | null = null;
    // launchd and systemd read a definition only when they start the job, so a new PATH waits for a restart.
    let staleDefinition = false;
    let quitting: 'keep' | 'stop' | null = null;
    // A start that first waits for an earlier stop to finish.
    let startingService: Promise<void> | null = null;
    let restartingService: Promise<void> | null = null;
    let crash: DaemonCrash | null = null;
    let endsInARow = 0;
    let spawnedAt = 0;
    const manager = deps.support === 'supported' ? deps.manager : null;
    const onDisk = (): string | null => manager?.read() ?? null;
    const commandLineService = (): boolean => {
        const definition = onDisk();
        return definition !== null && definitionRunsProgram(definition, deps.commandLineProgram);
    };
    // Whatever is not this installation's stays as it is found: never installed over, started, stopped or removed.
    const foreign = (): boolean => serviceOwnership(onDisk(), deps) === 'other';
    const managed = (): boolean => manager !== null && !foreign();
    const keepRunning = (): boolean => managed() && deps.setting.read();

    const state = (): ShellServiceState => {
        let linger: boolean | null = null;
        if (manager?.linger) {
            try {
                linger = manager.linger.enabled();
            } catch {
                linger = null;
            }
        }
        const commandLine = commandLineService();
        const unknown = manager !== null && !commandLine && foreign() ? foreignService(manager.path) : null;
        return {
            support: deps.support,
            keepRunning: keepRunning(),
            owner,
            failure: respawnFailure ?? failure ?? unknown,
            linger,
            pendingRestart,
            commandLineService: commandLine,
            crash
        };
    };

    const uninstallWhenOff = (): void => {
        if (!manager || serviceOwnership(onDisk(), deps) !== 'this' || deps.setting.read()) {
            return;
        }
        try {
            // A loaded service keeps running without its file, while the next login starts nothing.
            manager.uninstall();
        } catch (e) {
            failure = asError(e).message;
        }
    };

    const spawn = async (): Promise<void> => {
        spawnedAt = deps.now();
        deps.spawnDaemon(ended);
        owner = 'app';
        await deps.waitForHealth(() => true);
    };

    /* The app's own daemon ended. Unless a quit ended it, it is started again, with a longer pause each time it ends again soon. */
    const ended = (): void => {
        if (quitting || owner !== 'app') {
            return;
        }
        endsInARow = deps.now() - spawnedAt >= STAYED_UP_MS ? 1 : endsInARow + 1;
        const restarting = endsInARow <= RESPAWNS;
        crash = { total: (crash?.total ?? 0) + 1, restarting };
        deps.publish(state());
        if (!restarting) {
            deps.report({ kind: 'daemon-gave-up', ends: endsInARow });
        } else {
            deps.after(FIRST_PAUSE_MS * 2 ** (endsInARow - 1), () => {
                if (!quitting) {
                    void respawn();
                }
            });
        }
    };

    const respawn = async (): Promise<void> => {
        const before = crash;

        try {
            await spawn();
        } catch (e) {
            // A daemon that ended while it was waited for is a crash of its own by now, which starts the next one.
            if (quitting || crash !== before) {
                return;
            }

            respawnFailure = asError(e).message;
            deps.report({ kind: 'daemon-start-failed', reason: respawnFailure });
            deps.publish(state());

            return;
        }

        if (respawnFailure !== null) {
            respawnFailure = null;
            deps.publish(state());
        }
    };

    /* The service did not come up: it is stopped so it cannot fight the app for the port, and the app runs its own daemon. */
    const fallBack = async (service: ServiceManager, step: 'start' | 'restart', e: unknown): Promise<void> => {
        failure = asError(e).message;
        deps.report({ kind: 'service-fallback', step, reason: failure });
        try {
            service.stop();
        } catch {
            // Stopping a service that never started has nothing to report.
        }
        // Settled, so a service still booting when it was stopped is waited out, not taken for a stranger that cannot prove itself.
        const port = await deps.settle();
        if (quitting) {
            return;
        }
        switch (port.kind) {
            case 'free':
                await spawn();
                return;
            case 'starting':
                owner = null;
                throw new Error(STILL_STARTING);
            case 'ready':
                owner = 'external';
                return;
        }
    };

    const restart = async (service: ServiceManager): Promise<void> => {
        await deps.settleDaemon();

        // On Windows the save can already have stopped the daemon when a normal quit arrives.
        if (quitting !== 'stop' && !foreign()) {
            await service.restart();
        }
    };

    const runService = async (service: ServiceManager, what: 'start' | 'restart'): Promise<void> => {
        if (quitting || foreign()) {
            return;
        }

        try {
            if (!service.isInstalled()) {
                service.install(deps.definition());
            }

            // A quit can arrive before the first health check answers.
            owner = 'service';

            if (what === 'restart') {
                restartingService = restart(service);
                await restartingService;
            } else {
                startingService = service.start() ?? null;
                await startingService;
            }

            if (!quitting) {
                await deps.waitForHealth((health) => sameBuild(health, deps.expected));
            }
        } catch (e) {
            if (!quitting) {
                owner = null;
                await fallBack(service, what, e);
            }
        } finally {
            startingService = null;
            restartingService = null;
            uninstallWhenOff();
        }
    };

    /* Restarts the service onto the definition on disk, unless that would end what runs on it. */
    const applyDefinition = async (service: ServiceManager): Promise<void> => {
        staleDefinition = decideRestart(await deps.work()) === 'ask';
        if (!staleDefinition && !quitting) {
            await runService(service, 'restart');
        }
    };

    const refresh = async (): Promise<ShellServiceState> => {
        if (staleDefinition && manager && owner === 'service') {
            await applyDefinition(manager);
        }
        const pending = pendingRestart;
        if (pending === null || quitting) {
            return state();
        }
        const port = await deps.probe();
        // A person can restart or quit while either answer is on its way.
        if (pending !== pendingRestart || quitting) {
            return state();
        }
        if (port.kind === 'ready' && sameBuild(port.build, deps.expected)) {
            pendingRestart = null;
            return state();
        }
        if (manager && pending.answered) {
            const work = await deps.work();
            if (pending === pendingRestart && !quitting && decideRestart(work) === 'restart') {
                pendingRestart = null;
                failure = null;
                await runService(manager, 'restart');
            }
        }
        return state();
    };

    /*
     * Installs the app's definition when it differs, and returns whether that changed it. A service of the command line or another
     * installation is used as it is, the way that command leaves the app's alone. A failure is kept and reported, and the
     * start goes on without the service.
     */
    const installDefinition = (service: ServiceManager | null): boolean => {
        if (service === null) {
            return false;
        }
        try {
            deps.prepare();
            const definition = deps.definition();
            // Use the service even with background use off, so turning it on needs no daemon restart.
            return onDisk() !== definition && service.install(definition);
        } catch (e) {
            failure = asError(e).message;
            deps.report({ kind: 'service-fallback', step: 'install', reason: failure });
            return false;
        }
    };

    /* Carries a decision out; false when the person chose to quit instead. */
    const carryOut = async (decision: StartDecision, definitionChanged: boolean): Promise<boolean> => {
        if (quitting) {
            return false;
        }

        switch (decision.kind) {
            case 'still-starting':
                owner = null;
                // It answers nothing but /health yet, so the proof would fail and read as a stranger on the port. The caller reports the throw.
                throw new Error(STILL_STARTING);
            case 'spawn':
                await spawn();
                return true;
            case 'attach-external':
                owner = 'external';
                return true;
            case 'attach':
                owner = 'service';
                if (definitionChanged) {
                    await applyDefinition(decision.service);
                }
                return true;
            case 'start-service':
                await runService(decision.service, 'start');

                return true;
            case 'restart-service': {
                const { service } = decision;
                const proven = await deps.verify();

                if (quitting) {
                    return false;
                }

                if (!proven) {
                    // A build from before the proof cannot show it is ours, and nothing is sent to it or loaded from it until it restarted.
                    if (!(await deps.askRestart())) {
                        return false;
                    }

                    await runService(service, 'restart');

                    return true;
                }

                const work = await deps.work();

                if (quitting) {
                    return false;
                }

                if (decideRestart(work) === 'restart') {
                    await runService(service, 'restart');

                    return true;
                }

                // The old daemon keeps the port for now: a restart would end what runs on it without a word.
                owner = 'service';
                const ending = work === null ? null : endsOnRestart(work);
                pendingRestart = { work: ending === null ? null : ending.terminals + ending.agents, answered: false };
                return true;
            }
            default:
                return decision satisfies never;
        }
    };

    return {
        state,
        async start() {
            quitting = null;
            pendingRestart = null;
            failure = null;
            respawnFailure = null;
            staleDefinition = false;
            const service = manager !== null && managed() ? manager : null;
            const definitionChanged = installDefinition(service);
            // From here every way out, a throw included, takes the definition away again while background use is off.
            try {
                const port = await deps.settle();
                // Asked first, since a daemon refused by the lock only ends, and the app would wait out its time for an answer.
                const holder = port.kind === 'free' ? await deps.elsewhere() : null;

                if (holder !== null) {
                    throw new HomeInUseError(holder);
                }

                const decision = decideStart(port, deps.expected, failure === null ? service : null);

                if (!(await carryOut(decision, definitionChanged)) || quitting) {
                    return false;
                }

                const proven = await deps.verify();

                if (quitting) {
                    return false;
                }

                if (!proven) {
                    throw new Error(UNPROVEN);
                }

                return true;
            } catch (error) {
                if (quitting) {
                    return false;
                }

                throw error;
            } finally {
                uninstallWhenOff();
            }
        },
        setKeepRunning(next) {
            if (!manager || foreign()) {
                return state();
            }
            try {
                deps.setting.write(next);
                if (next) {
                    manager.install(deps.definition());
                } else {
                    manager.uninstall();
                }
                if (owner !== 'app') {
                    failure = null;
                }
            } catch (e) {
                failure = asError(e).message;
            }
            return state();
        },
        survivesQuit(stopMachine) {
            // A daemon the app never ran, such as the one `bun dev` runs, is not the app's to end.
            if (owner === null || owner === 'external') {
                return true;
            }
            return !stopMachine && owner === 'service' && keepRunning();
        },
        async quit(stopMachine) {
            quitting = !stopMachine && keepRunning() ? 'keep' : 'stop';

            if (owner === 'app') {
                deps.killDaemon();
                // The switch went on while the app ran its own daemon: the service takes over now. It may find the
                // port still held for a moment, and then exits and is started again by its keep-alive.
                if (manager && quitting === 'keep') {
                    try {
                        await manager.start();
                    } catch (e) {
                        console.error('The background service did not start', e);
                    }
                }
                return;
            }

            if (owner !== 'service' || !manager || foreign()) {
                return;
            }

            if (startingService) {
                // Electron can exit before the service started, and a stop now would be undone by the start that still waits.
                try {
                    await startingService;
                } catch (error) {
                    console.error('The background service did not start', error);
                }
            }

            if (stopMachine) {
                // Until the next start, which installs it again while the switch is on.
                manager.stop();
                manager.uninstall();

                return;
            }

            if (quitting === 'stop') {
                manager.stop();
            } else if (restartingService) {
                // Electron can exit as soon as the quit is confirmed. Leave the service running first.
                try {
                    await restartingService;
                } catch (error) {
                    console.error('The background service did not restart', error);
                }
            }
        },
        enableLinger() {
            if (manager?.linger) {
                try {
                    manager.linger.enable();
                } catch (e) {
                    // Only in this answer: `failure` says why the service does not run, which lingering does not change.
                    return { ...state(), failure: asError(e).message };
                }
            }
            return state();
        },
        async restartNow() {
            if (!manager || pendingRestart === null) {
                return state();
            }
            pendingRestart = null;
            failure = null;
            await runService(manager, 'restart');
            return state();
        },
        restartWhenIdle() {
            if (pendingRestart !== null) {
                pendingRestart = { ...pendingRestart, answered: true };
            }
            return state();
        },
        refresh() {
            // A service restart and its fallback can outlast the interval that asks again.
            refreshing ??= refresh()
                .catch((e: unknown) => {
                    failure = asError(e).message;
                    deps.report({ kind: 'daemon-start-failed', reason: failure });
                    return state();
                })
                .finally(() => {
                    refreshing = null;
                });
            return refreshing;
        },
        unsettled() {
            return pendingRestart !== null || (staleDefinition && owner === 'service');
        }
    };
}
