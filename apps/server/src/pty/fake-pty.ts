import { signalExitCode, type KeptPty, type PtyAdapter, type PtyProcess, type PtySpawnOptions } from './pty.ts';

const encoder = new TextEncoder();

/*
 * A PTY that runs nothing: it records what the session layer asks of it and produces output and an
 * exit only when a test says so. There is deliberately no shell behind it, so a test asserts the
 * line the daemon typed rather than what some shell made of that line.
 */
class FakePty implements PtyProcess {
    readonly pid: number;
    // A test sets it for a process a restarted daemon takes over.
    outlives = false;
    note: string | null = null;
    readOffset = 0;
    savedOffset = 0;
    private readonly output: Uint8Array[] = [];
    readonly options: PtySpawnOptions;
    readonly input: string[] = [];
    readonly resizes: Array<{ cols: number; rows: number }> = [];
    readonly signals: NodeJS.Signals[] = [];
    // Resolves with the exit code, so a test waits on the event itself instead of polling for it.
    readonly exited: Promise<number>;
    exitCode: number | null = null;
    // A kill still running, as a taskkill on Windows is; a test sets it to hold the daemon's shutdown.
    pendingKill: Promise<void> | null = null;
    private dataCallback: ((data: Uint8Array) => void) | null = null;
    private exitCallback: ((exitCode: number) => void) | null = null;
    private resolveExit: (exitCode: number) => void = () => undefined;

    constructor(pid: number, options: PtySpawnOptions) {
        this.pid = pid;
        this.options = options;
        this.exited = new Promise((resolve) => {
            this.resolveExit = resolve;
        });
    }

    get typed(): string {
        return this.input.join('');
    }

    write(data: string): void {
        this.input.push(data);
    }

    resize(cols: number, rows: number): void {
        this.resizes.push({ cols, rows });
    }

    /*
     * Every signal ends the fake, so no test sits out the SIGKILL escalation. The exit is a microtask
     * later because a real process never exits inside the kill call, and `Session.kill` arms its
     * escalation timer after that call returns.
     */
    kill(signal: NodeJS.Signals = 'SIGHUP'): void {
        this.signals.push(signal);
        queueMicrotask(() => this.exit(signalExitCode(signal)));
    }

    killSettled(): Promise<void> {
        return this.pendingKill ?? Promise.resolve();
    }

    onData(callback: (data: Uint8Array) => void): void {
        this.dataCallback = callback;
    }

    onExit(callback: (exitCode: number) => void): void {
        this.exitCallback = callback;
    }

    remember(note: string): void {
        this.note = note;
    }

    read(offset: number): void {
        this.readOffset = offset;
    }

    saved(offset: number): void {
        this.savedOffset = offset;
    }

    /* The daemon that listened is gone; what comes now waits for the next one. */
    abandon(): void {
        this.dataCallback = null;
        this.exitCallback = null;
    }

    /* Says again what no snapshot holds, as a host does for a new daemon. */
    follow(): void {
        this.dataCallback?.(Buffer.concat(this.output).subarray(this.savedOffset));

        if (this.exitCode !== null) {
            this.exitCallback?.(this.exitCode);
        }
    }

    emit(text: string): void {
        this.emitBytes(encoder.encode(text));
    }

    /* Raw bytes of one read, for output that splits a character between two reads. */
    emitBytes(bytes: Uint8Array): void {
        if (this.exitCode !== null) {
            throw new Error(`The PTY of pid ${this.pid} has exited`);
        }
        this.output.push(bytes.slice());
        this.dataCallback?.(bytes);
    }

    exit(exitCode: number): void {
        if (this.exitCode !== null) {
            return;
        }
        this.exitCode = exitCode;
        this.resolveExit(exitCode);
        this.exitCallback?.(exitCode);
    }
}

export class FakePtyAdapter implements PtyAdapter {
    readonly spawned: FakePty[] = [];
    /* How the last daemon let go of its processes; null while it holds them. */
    released: 'keep' | 'end' | null = null;
    /* Whether what is spawned goes on without its daemon, as under a process host. */
    outlives = false;
    private nextPid = 10_000;

    async spawn(options: PtySpawnOptions): Promise<PtyProcess> {
        const pty = new FakePty(this.nextPid++, options);
        pty.outlives = this.outlives;
        this.spawned.push(pty);
        return pty;
    }

    /* A second manager over this adapter is a daemon that restarted. */
    async kept(): Promise<KeptPty[]> {
        return this.released === 'keep'
            ? this.spawned
                  .filter((pty) => pty.outlives)
                  .map((pty) => ({
                      pty,
                      cols: pty.resizes.at(-1)?.cols ?? pty.options.cols,
                      rows: pty.resizes.at(-1)?.rows ?? pty.options.rows,
                      note: pty.note,
                      from: pty.savedOffset,
                      follow: () => pty.follow()
                  }))
            : [];
    }

    async release(how: 'keep' | 'end'): Promise<void> {
        this.released = how;

        if (how === 'keep') {
            for (const pty of this.spawned) {
                pty.abandon();
            }
        }
    }

    /* The most recent PTY spawned for a session id, which is the live one after a recreate. */
    forSession(sessionId: string): FakePty {
        const pty = this.spawned.findLast((candidate) => candidate.options.env.RUIMTE_SESSION_ID === sessionId);
        if (!pty) {
            throw new Error(`No PTY was spawned for ${sessionId}`);
        }
        return pty;
    }
}
