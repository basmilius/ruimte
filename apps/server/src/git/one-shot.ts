import { cliExecutable, defaultAccountEnv, type ChatProvider } from '@adecore/agents/providers';
import type { AgentKind } from '@ruimte/contracts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { GitError, streamWithTimeout, type GitResult } from './run.ts';

/* What a run asks of its CLI beyond an answer to the prompt. */
export interface OneShotNeeds {
    /* The only built-in tools Claude Code starts with, and then no MCP servers: the definitions of all of them cost more than a short prompt. */
    claudeTools?: readonly string[];
}

/*
 * A git task answered by the agent CLI the machine already has, in its own one-shot print mode: no
 * chat, no session, no SDK, one process that reads a prompt and prints an answer.
 */
export interface OneShotOptions extends OneShotNeeds {
    provider?: AgentKind;
    /* The CLI, model and account the machine chose for short texts; it decides who answers and how it runs. */
    writer?: TextWriter;
    /* The process, so `git.cancel` can end a CLI that is taking its time. */
    onSpawn?(kill: () => void): void;
    /* Where the CLI runs for a checkout; the checkout itself unless it is not to be trusted with the CLI's configuration. */
    cwdFor?(folder: string): Promise<string>;
}

/* A prepared pick of the machine's text model: one CLI run under the chosen model and account. */
export interface TextWriter {
    readonly provider: ChatProvider;
    run(cwd: string, prompt: string, timeoutMs: number, onSpawn?: (kill: () => void) => void, needs?: OneShotNeeds): Promise<GitResult>;
}

/* The CLI that answers, or a refusal that says no CLI here can `task`. */
export async function oneShotProvider(registry: ProviderRegistry, options: OneShotOptions, task: string): Promise<ChatProvider> {
    if (options.writer !== undefined) {
        return options.writer.provider;
    }
    const provider = await registry.oneShotProvider(options.provider);
    if (provider === null) {
        throw new GitError('git-failed', `No agent CLI on this machine can ${task}.`);
    }
    return provider;
}

/*
 * How a one-shot CLI gets its prompt: on stdin where it reads it there, since an argument is capped and
 * shows in the process list. A model goes in as `--model`, which all of these CLIs take. `env` holds the
 * provider's variables for a one-shot run, which every runner lays over the environment it starts the CLI in.
 */
export function oneShotRun(
    provider: ChatProvider,
    prompt: string,
    model: string | null = null,
    needs: OneShotNeeds = {}
): { args: string[]; stdin?: string; env?: Record<string, string> } | null {
    // `--tools` takes every value up to the next flag, so a flag always follows it.
    const toolArgs =
        needs.claudeTools !== undefined && provider.claudeCode !== undefined ? ['--tools', needs.claudeTools.join(','), '--strict-mcp-config'] : [];
    const flags = [...toolArgs, ...(model === null ? [] : ['--model', model])];
    const env = provider.oneShotEnv === undefined ? {} : { env: { ...provider.oneShotEnv } };

    if (provider.oneShotStdinArgs) {
        const args = [...provider.oneShotStdinArgs];
        // Codex's stdin marker is positional, so flags must precede it.
        const at = provider.kind === 'codex' && args.at(-1) === '-' ? args.length - 1 : args.length;
        args.splice(at, 0, ...flags);

        return { args, stdin: prompt, ...env };
    }
    const args = provider.oneShotArgs?.(prompt) ?? null;
    return args === null ? null : { args: [...args, ...flags], ...env };
}

/* What a CLI's default account sets over the daemon's environment, such as its own folder where its accounts run apart. */
function defaultAccountOf(provider: ChatProvider): Record<string, string> {
    const env = defaultAccountEnv(provider, process.env);
    const changed: Record<string, string> = {};

    for (const [name, value] of Object.entries(env)) {
        if (value !== undefined && value !== process.env[name]) {
            changed[name] = value;
        }
    }

    return changed;
}

export async function runOneShot(provider: ChatProvider, top: string, prompt: string, timeoutMs: number, options: OneShotOptions): Promise<GitResult> {
    if (options.writer !== undefined) {
        return await options.writer.run(top, prompt, timeoutMs, options.onSpawn, { claudeTools: options.claudeTools });
    }
    const run = oneShotRun(provider, prompt, null, options);
    if (run === null) {
        throw new GitError('git-failed', `${provider.name} cannot answer a single prompt.`);
    }
    return await streamWithTimeout(cliExecutable(provider), run.args, (await options.cwdFor?.(top)) ?? top, timeoutMs, {
        onSpawn: options.onSpawn,
        stdin: run.stdin,
        env: { ...defaultAccountOf(provider), ...run.env }
    });
}

/*
 * The JSON object out of whatever a CLI wrote around it, from the first `{` to the last `}`: a
 * print-mode run still prints a line about the session, and a model still opens with a word now and
 * then. Undefined when that is no JSON.
 */
export function jsonObjectIn(output: string): unknown {
    const start = output.indexOf('{');
    const end = output.lastIndexOf('}');
    if (start < 0 || end <= start) {
        return undefined;
    }
    try {
        return JSON.parse(output.slice(start, end + 1));
    } catch {
        return undefined;
    }
}
