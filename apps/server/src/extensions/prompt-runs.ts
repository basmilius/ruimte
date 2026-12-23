import type { Clock } from '@adecore/agents/coordination';
import { cliExecutable, defaultAccountEnv, type ChatProvider } from '@adecore/agents/providers';
import { errorText } from '../error-text.ts';
import { oneShotProvider, oneShotRun } from '../git/one-shot.ts';
import { killGroup } from '../git/run.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { ExtensionRefusal } from './refusal.ts';

// Whoever asked has no deadline of its own, so every run gets this one.
const RUN_TIMEOUT_MS = 180_000;
// How long a CLI that was told to end may take before it is forced to.
const FORCE_AFTER_MS = 5_000;
const STDERR_TAIL_CHARS = 2_000;

interface PromptRunner {
    providers: ProviderRegistry;
    clock: Clock;
}

interface PromptOptions {
    prompt: string;
    provider?: string | undefined;
}

/* A stop somebody asks a run for, also one that comes before its CLI started. */
export class RunStop {
    stopped = false;

    private child: { kill(): void } | null = null;

    started(child: { kill(): void }): void {
        this.child = child;

        // A stop that came while the CLI started.
        if (this.stopped) {
            child.kill();
        }
    }

    kill(): void {
        this.stopped = true;
        this.child?.kill();
    }
}

/* The last `limit` characters of a stream, read to its end so the process never waits on a full pipe. */
async function tailOf(stream: ReadableStream<Uint8Array>, limit: number): Promise<string> {
    const decoder = new TextDecoder();
    let tail = '';

    for await (const piece of stream) {
        tail = `${tail}${decoder.decode(piece, { stream: true })}`.slice(-limit);
    }

    return tail;
}

function spawnPrompt(provider: ChatProvider, folder: string, prompt: string) {
    const run = oneShotRun(provider, prompt);

    if (run === null) {
        throw new ExtensionRefusal('unavailable', `${provider.name} cannot answer a single prompt`);
    }

    try {
        return Bun.spawn([cliExecutable(provider), ...run.args], {
            cwd: folder,
            env: { ...defaultAccountEnv(provider, process.env), GIT_TERMINAL_PROMPT: '0', ...run.env },
            stdin: run.stdin === undefined ? 'ignore' : new TextEncoder().encode(run.stdin),
            stdout: 'pipe',
            stderr: 'pipe',
            // A group of its own, since what the CLI started may hold its output open after the CLI is gone.
            detached: true
        });
    } catch (e) {
        throw new ExtensionRefusal('failed', `${provider.name} could not be started: ${errorText(e)}`);
    }
}

/*
 * One process that reads a prompt and prints an answer, each piece handed to `chunk`. Only a run somebody stopped ends
 * without a word: one that ran past its deadline, left with a code or was ended by a signal from elsewhere fails.
 */
export async function streamPrompt(
    { providers, clock }: PromptRunner,
    folder: string,
    { prompt, provider: kind }: PromptOptions,
    stop: RunStop,
    chunk: (text: string) => void
): Promise<void> {
    const provider = await oneShotProvider(providers, kind === undefined ? {} : { provider: kind as ChatProvider['kind'] }, 'answer an extension');

    if (stop.stopped) {
        return;
    }

    const child = spawnPrompt(provider, folder, prompt);
    const stderr = tailOf(child.stderr, STDERR_TAIL_CHARS).catch(() => '');
    const decoder = new TextDecoder();
    let timedOut = false;
    let forcing: unknown = null;

    const end = (): void => {
        killGroup(child, 'SIGTERM');
        forcing ??= clock.setTimeout(() => killGroup(child, 'SIGKILL'), FORCE_AFTER_MS);
    };
    const deadline = clock.setTimeout(() => {
        timedOut = true;
        end();
    }, RUN_TIMEOUT_MS);

    stop.started({ kill: end });

    try {
        for await (const piece of child.stdout) {
            chunk(decoder.decode(piece, { stream: true }));
        }

        await child.exited;
    } finally {
        clock.clearTimeout(deadline);

        // A read that broke off leaves the process running otherwise.
        if (child.exitCode === null && child.signalCode === null) {
            end();
        }

        void child.exited.then(() => clock.clearTimeout(forcing));
    }

    if (stop.stopped) {
        return;
    }

    if (timedOut) {
        throw new ExtensionRefusal('timeout', `${provider.name} did not answer within ${RUN_TIMEOUT_MS / 1000} seconds`);
    }

    if (child.exitCode !== 0) {
        // One that is not signed in says so on stderr. One a signal ended may have said nothing.
        const said = (await stderr).trim();

        throw new ExtensionRefusal('failed', `${provider.name} did not answer: ${said === '' ? `it ended with ${child.signalCode ?? child.exitCode}` : said}`);
    }
}

/* The same run with its answer whole. A run somebody stopped has none, so it fails. */
export async function runPrompt(runner: PromptRunner, folder: string, options: PromptOptions, stop: RunStop): Promise<{ text: string }> {
    let text = '';

    await streamPrompt(runner, folder, options, stop, (piece) => (text += piece));

    if (stop.stopped) {
        throw new ExtensionRefusal('failed', 'The extension stopped the run');
    }

    return { text };
}

/* What `run` does with a stop that comes as the signal of an ask of `server/`. */
export async function stoppedBy<Result>(signal: AbortSignal | undefined, run: (stop: RunStop) => Promise<Result>): Promise<Result> {
    const stop = new RunStop();
    const kill = (): void => stop.kill();

    if (signal?.aborted === true) {
        stop.kill();
    }

    signal?.addEventListener('abort', kill, { once: true });

    try {
        return await run(stop);
    } finally {
        signal?.removeEventListener('abort', kill);
    }
}
