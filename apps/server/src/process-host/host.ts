import { errorText } from '../error-text.ts';
import type { PtyAdapter, PtyProcess } from '../pty/pty.ts';
import type { Timers } from '../timers.ts';
import { KeptOutput } from './kept-output.ts';
import { HOST_PROTOCOL, type HostedProcess, type HostMessage, type HostOutput, type HostRequest } from './protocol.ts';

/* What one process may have waiting for the next daemon. A full screen of any program redraws well within it. */
const KEEP_LIMIT = 4 * 1024 * 1024;
/* How far a process may run ahead of the daemon's screen before it is slowed down. Other terminals wait behind what is on its way, so more costs them their echo. */
const AHEAD_LIMIT = 256 * 1024;
const SLOW_DOWN_MS = 1;

/*
 * How long processes live on without a daemon, counted in ticks and not on the clock, since a
 * computer that slept through the wait had no time to start one.
 */
const ORPHAN_TICK_MS = 30_000;
const ORPHAN_TICKS = 20;

const END_GRACE_MS = 2_000;

/* The daemon at the other end. */
export interface DaemonLink {
    send(message: HostMessage): void;
    output(output: HostOutput): void;
}

export interface ProcessHostOptions {
    adapter: PtyAdapter;
    build: string | null;
    pid: number;
    timers: Timers;
    /* Runs once the event loop came round, so the many small reads of a flood leave as one frame. */
    soon(run: () => void): void;
    /* Holds the process for a moment, the only brake there is: Bun's terminal cannot be told to stop reading. */
    pause(ms: number): void;
    exit(): void;
}

interface Kept {
    id: number;
    process: PtyProcess;
    cols: number;
    rows: number;
    note: string | null;
    output: KeptOutput;
    /* Read in this turn of the loop and not in `output` yet. */
    fresh: Uint8Array[];
    freshBytes: number;
    /* How far the daemon's screen got. */
    read: number;
    followed: boolean;
    exitCode: number | null;
}

/*
 * Holds the terminals of a machine so its daemon can be replaced while they run. It knows nothing of
 * sessions: the daemon leaves a note with each process that the next daemon reads. It lives until its
 * last process ended, and ends them itself when no daemon comes back for them.
 */
export class ProcessHost {
    private readonly options: ProcessHostOptions;
    private readonly processes = new Map<number, Kept>();
    private daemon: DaemonLink | null = null;
    private nextId = 1;
    private retired = false;
    private ending = false;
    private stopWaiting: (() => void) | null = null;

    constructor(options: ProcessHostOptions) {
        this.options = options;
    }

    /* A daemon that connected; false when another one is still there, and then nothing changed. */
    connect(link: DaemonLink): boolean {
        if (this.daemon !== null) {
            link.send({ type: 'taken' });

            return false;
        }

        this.stopWaiting?.();
        this.stopWaiting = null;
        this.daemon = link;
        link.send({
            type: 'hello',
            protocol: HOST_PROTOCOL,
            build: this.options.build,
            pid: this.options.pid,
            processes: [...this.processes.values()].map((kept) => this.describe(kept))
        });

        return true;
    }

    disconnect(link: DaemonLink): void {
        if (this.daemon !== link) {
            return;
        }

        this.daemon = null;

        for (const kept of this.processes.values()) {
            kept.followed = false;
        }

        if (!this.leaveWhenDone()) {
            this.waitForDaemon(ORPHAN_TICKS);
        }
    }

    receive(link: DaemonLink, request: HostRequest): void {
        if (this.daemon !== link) {
            return;
        }

        switch (request.type) {
            case 'spawn':
                void this.spawn(link, request);
                break;
            case 'retire':
                this.retired = true;
                this.leaveWhenDone();
                break;
            case 'end':
                this.end();
                break;
            default: {
                const kept = this.processes.get(request.id);

                if (kept !== undefined) {
                    this.apply(link, kept, request);
                }
            }
        }
    }

    end(): void {
        if (this.ending) {
            return;
        }

        this.ending = true;
        const running = [...this.processes.values()].filter((kept) => kept.exitCode === null);

        if (running.length === 0) {
            this.options.exit();

            return;
        }

        for (const kept of running) {
            this.signal(kept, 'SIGHUP');
        }

        // A shell that traps the hangup would otherwise keep the host, and itself, alive for ever.
        this.options.timers.set(() => {
            for (const kept of running.filter((candidate) => candidate.exitCode === null)) {
                this.signal(kept, 'SIGKILL');
            }

            this.options.timers.set(() => this.options.exit(), END_GRACE_MS);
        }, END_GRACE_MS);
    }

    private apply(link: DaemonLink, kept: Kept, request: Exclude<HostRequest, { type: 'spawn' | 'retire' | 'end' }>): void {
        switch (request.type) {
            case 'follow':
                this.follow(link, kept);
                break;
            case 'write':
                if (kept.exitCode === null) {
                    kept.process.write(request.data);
                }

                break;
            case 'resize':
                kept.cols = request.cols;
                kept.rows = request.rows;

                if (kept.exitCode === null) {
                    kept.process.resize(request.cols, request.rows);
                }

                break;
            case 'kill':
                this.signal(kept, request.signal);
                break;
            case 'remember':
                kept.note = request.note;
                break;
            case 'read':
                kept.read = Math.max(kept.read, request.offset);
                break;
            case 'saved':
                kept.output.dropUpTo(request.offset);
                break;
            case 'forget':
                if (kept.exitCode !== null) {
                    this.processes.delete(kept.id);
                    this.leaveWhenDone();
                }

                break;
        }
    }

    private async spawn(link: DaemonLink, { request, options }: Extract<HostRequest, { type: 'spawn' }>): Promise<void> {
        let process: PtyProcess;

        try {
            process = await this.options.adapter.spawn(options);
        } catch (e) {
            link.send({ type: 'refused', request, message: errorText(e) });

            return;
        }

        const kept: Kept = {
            id: this.nextId++,
            process,
            cols: options.cols,
            rows: options.rows,
            note: null,
            output: new KeptOutput(KEEP_LIMIT),
            fresh: [],
            freshBytes: 0,
            read: 0,
            followed: this.daemon === link,
            exitCode: null
        };
        this.processes.set(kept.id, kept);
        link.send({ type: 'spawned', request, id: kept.id, pid: process.pid });
        process.onData((bytes) => this.received(kept, bytes));
        process.onExit((exitCode) => this.exited(kept, exitCode));
    }

    private follow(link: DaemonLink, kept: Kept): void {
        this.gather(kept);
        kept.followed = true;
        kept.read = kept.output.from;

        for (const block of kept.output.all()) {
            link.output({ id: kept.id, ...block });
        }

        if (kept.exitCode !== null) {
            link.send({ type: 'exit', id: kept.id, exitCode: kept.exitCode });
        }
    }

    private received(kept: Kept, bytes: Uint8Array): void {
        if (kept.freshBytes === 0) {
            this.options.soon(() => this.gather(kept));
        }

        // Bun hands every read out of one buffer it fills again.
        kept.fresh.push(bytes.slice());
        kept.freshBytes += bytes.length;

        if (kept.followed && kept.output.end + kept.freshBytes - kept.read > AHEAD_LIMIT) {
            this.options.pause(SLOW_DOWN_MS);
        }
    }

    private gather(kept: Kept): void {
        if (kept.freshBytes === 0) {
            return;
        }

        const block = kept.output.add(kept.fresh.length === 1 ? kept.fresh[0]! : Buffer.concat(kept.fresh, kept.freshBytes));
        kept.fresh = [];
        kept.freshBytes = 0;

        if (kept.followed) {
            this.daemon?.output({ id: kept.id, ...block });
        }
    }

    private exited(kept: Kept, exitCode: number): void {
        this.gather(kept);
        kept.exitCode = exitCode;

        if (kept.followed) {
            this.daemon?.send({ type: 'exit', id: kept.id, exitCode });
        }

        if (this.ending && ![...this.processes.values()].some((other) => other.exitCode === null)) {
            this.options.exit();
        }
    }

    private signal(kept: Kept, signal: NodeJS.Signals): void {
        if (kept.exitCode === null) {
            kept.process.kill(signal);
        }
    }

    /* Whether nothing holds the host any more: no process, and no daemon that may still start one. */
    private leaveWhenDone(): boolean {
        if (this.processes.size > 0 || (this.daemon !== null && !this.retired)) {
            return false;
        }

        this.options.exit();

        return true;
    }

    private waitForDaemon(ticks: number): void {
        if (ticks === 0) {
            this.end();

            return;
        }

        this.stopWaiting = this.options.timers.set(() => this.waitForDaemon(ticks - 1), ORPHAN_TICK_MS);
    }

    private describe(kept: Kept): HostedProcess {
        this.gather(kept);

        return {
            id: kept.id,
            pid: kept.process.pid,
            cols: kept.cols,
            rows: kept.rows,
            note: kept.note,
            from: kept.output.from,
            exitCode: kept.exitCode
        };
    }
}
