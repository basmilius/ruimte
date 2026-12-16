import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { runProcess } from '@adecore/agents';
import { fraction, type ProbeEnv, type ProbeResult } from '@adecore/agents/usage';
import { isRecord } from '@adecore/utils/record';
import type { UsageWindow } from '@ruimte/contracts';

export const ANTIGRAVITY_USAGE_COMMAND: readonly string[] = ['agy', 'usage', '--json'];

/* `agy usage` came with this release; an older `agy` refuses the argument. */
const USAGE_SINCE = '1.5.22';

const USAGE_TIMEOUT_MS = 30_000;

/* The one sign-in with a quota of its own; an enterprise sign-in and an API key are billed elsewhere. */
const PERSONAL_SIGN_IN = 'oauth-personal';

const WINDOWS = new Map<string, { kind: UsageWindow['kind']; label: string; durationMs: number }>([
    ['5h', { kind: 'session', label: 'Session', durationMs: 5 * 60 * 60_000 }],
    ['weekly', { kind: 'weekly', label: 'Weekly', durationMs: 7 * 24 * 60 * 60_000 }]
]);

function jsonOf(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function slug(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
}

/* agy names a group after its models ("Gemini Models"); the label of a window needs only whose they are. */
function groupName(group: Record<string, unknown>): string {
    return typeof group.name === 'string' ? group.name.replace(/\s+models$/i, '').trim() : '';
}

function windowOf(group: string, bucket: unknown): UsageWindow | null {
    if (!isRecord(bucket) || typeof bucket.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) {
        return null;
    }

    const name = typeof bucket.window === 'string' ? bucket.window : '';
    const id = typeof bucket.id === 'string' && bucket.id !== '' ? bucket.id : name;

    if (id === '') {
        return null;
    }

    const known = WINDOWS.get(name) ?? { kind: 'other' as const, label: name === '' ? 'Usage' : name, durationMs: null };
    const resetsAt = typeof bucket.reset_time === 'string' ? Date.parse(bucket.reset_time) : Number.NaN;

    return {
        id: group === '' ? id : `${slug(group)}/${id}`,
        kind: known.kind,
        label: group === '' ? known.label : `${known.label} · ${group}`,
        used: fraction(1 - bucket.remaining_fraction),
        // agy puts the Unix epoch where a window has not started, which is no reset to count down to.
        resetsAt: resetsAt > 0 ? resetsAt : null,
        durationMs: known.durationMs
    };
}

/* What `agy usage --json` printed: a group per set of models that share a quota, a bucket per window of it. */
export function readAntigravityUsage(output: unknown): ProbeResult {
    const command = isRecord(output) && isRecord(output.command) ? output.command : null;
    const groups = command !== null && isRecord(command.data) ? command.data.groups : null;

    if (!Array.isArray(groups)) {
        return { unavailable: { reason: 'failed', message: 'Antigravity returned no readable usage' } };
    }

    const windows = groups.filter(isRecord).flatMap((group) => {
        const name = groupName(group);
        const buckets: unknown[] = Array.isArray(group.buckets) ? group.buckets : [];

        return buckets.map((bucket) => windowOf(name, bucket)).filter((window) => window !== null);
    });

    return { plan: null, windows, cost: null };
}

/* The kind of sign-in agy keeps in the settings of an account's home; null where it names none. */
async function signInOf(home: string): Promise<string | null> {
    // Missing until the first sign-in. A file that does not read decides nothing, and the command answers instead.
    const settings = jsonOf(await readFile(join(home, 'antigravity-acp', 'settings.json'), 'utf8').catch(() => ''));
    const auth = isRecord(settings) && isRecord(settings.auth) ? settings.auth : null;

    return auth !== null && typeof auth.type === 'string' ? auth.type : null;
}

/*
 * What is left of an Antigravity plan, asked of `agy` itself under the account's own sign-in. A key in the
 * environment is only seen to be there, never read: an account on one has no plan to ask for.
 */
export async function readAntigravityPlan(env: ProbeEnv, run: typeof runProcess = runProcess): Promise<ProbeResult> {
    if (env.GEMINI_API_KEY?.trim() || env.GOOGLE_API_KEY?.trim()) {
        return { unavailable: { reason: 'no-subscription', message: null } };
    }

    const signIn = await signInOf(env.GEMINI_HOME?.trim() || join(env.HOME ?? homedir(), '.gemini'));

    if (signIn !== null && signIn !== PERSONAL_SIGN_IN) {
        return { unavailable: { reason: 'no-subscription', message: 'This sign-in has no plan limits.' } };
    }

    const { exitCode, stdout, stderr } = await run(ANTIGRAVITY_USAGE_COMMAND, {
        // An update signs out every `agy` on the machine, so one the daemon starts never updates itself.
        env: { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
        timeoutMs: USAGE_TIMEOUT_MS
    });

    if (/unexpected argument\W+usage/i.test(stderr)) {
        // Not a failure to retry or to warn about: this reason is the one that leaves the account out of the limits.
        return { unavailable: { reason: 'not-installed', message: `agy ${USAGE_SINCE} or newer says what is left of the plan.` } };
    }

    if (stderr.includes('Please sign in')) {
        return { unavailable: { reason: 'failed', message: 'Sign in to Antigravity first.' } };
    }

    if (exitCode !== 0) {
        throw new Error(`agy usage ended with ${exitCode === null ? 'a signal' : `exit code ${exitCode}`}`);
    }

    return readAntigravityUsage(jsonOf(stdout));
}
