import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import type { Readable } from 'node:stream';
import { createStreamTransport, type LspTransport } from '@adecore/lsp';
import { bunRuntimeFile } from '@ruimte/service/runtime';
import { COMPILED } from '../version.ts';

/*
 * How a Node-based server runs without a Node on the machine. The compiled daemon has no JIT and no
 * `bun` in it, so a second executable beside it runs the server's script, and `<runtime> install`
 * installs the pinned packages. That one is a compiled program too, which is the `bun` CLI only while
 * `BUN_BE_BUN=1` is set. In a checkout the executable is bun itself and the variable changes nothing.
 * The variable is inherited, so the servers a server starts (tsserver) run the same way.
 */
export interface LanguageRuntime {
    command: string;
    env: Record<string, string>;
}

export function bunRuntime(compiled: boolean = COMPILED, executable: string = process.execPath): LanguageRuntime {
    return { command: compiled ? join(dirname(executable), bunRuntimeFile()) : executable, env: { BUN_BE_BUN: '1' } };
}

export interface LanguageProcessSpec {
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
}

export interface LanguageExit {
    code: number | null;
    signal: string | null;
    /* Why the process never ran, such as a command that does not exist. */
    error?: string;
}

/* A running server process, as far as the host needs to know: what it speaks over, what it says on stderr, and when it ends. */
export interface LanguageChild {
    readonly transport: LspTransport;
    onStderr(listener: (text: string) => void): void;
    readonly exited: Promise<LanguageExit>;
    kill(signal: 'SIGTERM' | 'SIGKILL'): void;
}

export type SpawnLanguageProcess = (spec: LanguageProcessSpec) => LanguageChild;

/*
 * The server runs in a process group of its own, so a stop reaches tsserver, which the language
 * server starts, and not only the language server.
 */
export function spawnLanguageProcess(spec: LanguageProcessSpec): LanguageChild {
    const detached = process.platform !== 'win32';
    const child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: { ...process.env, ...spec.env }, stdio: ['pipe', 'pipe', 'pipe'], detached });
    const closeListeners = new Set<(error?: Error) => void>();
    let ended = false;
    const finish = (error?: Error): void => {
        if (ended) {
            return;
        }
        ended = true;
        for (const listener of closeListeners) {
            listener(error);
        }
    };
    const exited = new Promise<LanguageExit>((resolve) => {
        child.once('error', (error) => {
            finish(error);
            resolve({ code: null, signal: null, error: error.message });
        });
        child.once('close', (code, signal) => {
            finish(code ? new Error(`The process exited with code ${code}`) : undefined);
            resolve({ code, signal });
        });
    });
    child.stdin.on('error', (error) => finish(error));
    const transport = createStreamTransport({
        write: (chunk) =>
            new Promise<void>((resolve, reject) => {
                child.stdin.write(chunk, (error) => (error ? reject(error) : resolve()));
            }),
        onData: (listener) => {
            child.stdout.on('data', listener);
            return { dispose: () => child.stdout.off('data', listener) };
        },
        onClose: (listener) => {
            closeListeners.add(listener);
            return { dispose: () => closeListeners.delete(listener) };
        },
        close: () => {
            child.stdin.destroy();
        }
    });
    return {
        transport,
        onStderr: (listener) => {
            child.stderr.setEncoding('utf8').on('data', listener);
        },
        exited,
        kill: (signal) => {
            try {
                if (detached && child.pid) {
                    process.kill(-child.pid, signal);
                } else {
                    child.kill(signal);
                }
            } catch {
                // The process is gone already.
            }
        }
    };
}

export type RunCommand = (spec: LanguageProcessSpec, onLine: (line: string) => void) => Promise<number>;

export const runCommand: RunCommand = (spec, onLine) =>
    new Promise((resolve, reject) => {
        const child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: { ...process.env, ...spec.env }, stdio: ['ignore', 'pipe', 'pipe'] });
        const ends = [child.stdout, child.stderr].map((stream) => readLines(stream, onLine));
        child.once('error', reject);
        child.once('close', (code) => {
            ends.forEach((end) => end());
            resolve(code ?? 1);
        });
    });

/* Hands on the lines of one stream as they complete; the answer hands on what is left once it ended. */
function readLines(stream: Readable, onLine: (line: string) => void): () => void {
    let pending = '';

    stream.setEncoding('utf8').on('data', (chunk: string) => {
        const lines = (pending + chunk).split(/\r?\n/);
        pending = lines.pop() ?? '';
        lines.forEach(onLine);
    });

    return () => {
        if (pending !== '') {
            onLine(pending);
        }
    };
}
