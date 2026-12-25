import { createPtyKill, type PtyKill } from './pty-kill.ts';
import { signalExitCode, type KeptPty, type PtyAdapter, type PtyProcess, type PtySpawnOptions } from './pty.ts';

// A backgrounded grandchild may keep the PTY open forever, so only wait briefly for trailing output.
const PTY_DRAIN_GRACE_MS = 250;

class BunPtyProcess implements PtyProcess {
    readonly pid: number;
    readonly outlives = false;
    private readonly process: ReturnType<typeof Bun.spawn>;
    private dataCallback: ((data: Uint8Array) => void) | null = null;
    private exitCallback: ((exitCode: number) => void) | null = null;
    private ptyClosed = false;
    private processExitCode: number | null = null;
    private exitReported = false;
    private drainTimer: ReturnType<typeof setTimeout> | null = null;
    private readonly killer: PtyKill;

    constructor(options: PtySpawnOptions) {
        this.process = Bun.spawn([options.shell, ...options.args], {
            cwd: options.cwd,
            env: options.env,
            terminal: {
                cols: options.cols,
                rows: options.rows,
                name: options.env.TERM ?? 'xterm-256color',
                data: (_terminal, data) => {
                    this.dataCallback?.(data);
                },
                exit: () => {
                    this.ptyClosed = true;
                    this.reportExitIfDone();
                }
            },
            onExit: (_subprocess, exitCode, signalCode) => {
                this.processExitCode = exitCode ?? signalExitCode(String(signalCode));
                this.reportExitIfDone();
            }
        });
        this.pid = this.process.pid;
        this.killer = createPtyKill({
            pid: this.pid,
            hasExited: () => this.processExitCode !== null,
            write: (data) => this.process.terminal?.write(data),
            signal: (signal) => this.process.kill(signal)
        });
    }

    write(data: string): void {
        this.process.terminal?.write(data);
    }

    resize(cols: number, rows: number): void {
        this.process.terminal?.resize(cols, rows);
    }

    kill(signal: NodeJS.Signals = 'SIGHUP'): void {
        this.killer.kill(signal);
    }

    killSettled(): Promise<void> {
        return this.killer.settled();
    }

    onData(callback: (data: Uint8Array) => void): void {
        this.dataCallback = callback;
    }

    onExit(callback: (exitCode: number) => void): void {
        this.exitCallback = callback;
    }

    // Nothing takes this process over, and its output is read no faster than the screen takes it.
    remember(): void {}

    read(): void {}

    saved(): void {}

    private reportExitIfDone(): void {
        if (this.exitReported || this.processExitCode === null) {
            return;
        }
        if (!this.ptyClosed && this.drainTimer === null) {
            this.drainTimer = setTimeout(() => this.finishExit(), PTY_DRAIN_GRACE_MS);
            return;
        }
        this.finishExit();
    }

    private finishExit(): void {
        if (this.exitReported) {
            return;
        }
        this.exitReported = true;
        if (this.drainTimer !== null) {
            clearTimeout(this.drainTimer);
            this.drainTimer = null;
        }
        // Closing the master side is what lets the event loop and any lingering grandchild go.
        this.process.terminal?.close();
        this.exitCallback?.(this.processExitCode ?? 0);
    }
}

export class BunPtyAdapter implements PtyAdapter {
    async spawn(options: PtySpawnOptions): Promise<PtyProcess> {
        return new BunPtyProcess(options);
    }

    async kept(): Promise<KeptPty[]> {
        return [];
    }

    async release(): Promise<void> {}
}
