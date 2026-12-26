const POLL_MS = 15_000;
// A push has its run within seconds; a commit that never gets one ends the wait instead of holding it.
const RUN_TRIES = 20;
const LOG_LINES = 60;
// A run is followed for many minutes, so one request that fails is no reason to stop. Several in a row are.
const REQUEST_TRIES = 5;
// A log may come a moment after its job ended, and the news that the job failed should not wait long for it.
const LOG_TRIES = 3;

export interface Job {
    readonly databaseId: number;
    readonly name: string;
    readonly status: string;
    readonly conclusion: string | null;
}

export interface Run {
    readonly status: string;
    readonly conclusion: string | null;
    readonly url: string;
    readonly jobs: readonly Job[];
}

export interface Ci {
    runOf(commit: string): Promise<number | null>;
    run(id: number): Promise<Run>;
    log(job: Job): Promise<string>;
    pause(): Promise<void>;
}

export interface Outcome {
    readonly ok: boolean;
    readonly text: string;
}

const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
// They only gather the other jobs, and fail as well in a run that a newer push canceled.
const GATHERING = new Set(['CI checks', 'native / Native checks']);

async function retried<T>(ci: Ci, ask: () => Promise<T>, tries = REQUEST_TRIES): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await ask();
        } catch (error) {
            if (attempt >= tries) {
                throw error;
            }

            await ci.pause();
        }
    }
}

async function logOf(ci: Ci, job: Job): Promise<string> {
    try {
        return await retried(ci, () => ci.log(job), LOG_TRIES);
    } catch (error) {
        return `No log: ${error instanceof Error ? error.message : String(error)}`;
    }
}

/**
 * Follows the CI run of a commit until it passes or its first job fails, whichever comes first. The other jobs of a
 * red run go on, since each may hold a failure of its own.
 */
export async function watchCi(commit: string, ci: Ci): Promise<Outcome> {
    let id = await retried(ci, () => ci.runOf(commit));

    for (let attempt = 1; id === null; attempt++) {
        if (attempt >= RUN_TRIES) {
            return { ok: false, text: `${commit} has no ci.yml run.` };
        }

        await ci.pause();
        id = await retried(ci, () => ci.runOf(commit));
    }

    const found = id;

    for (;;) {
        const run = await retried(ci, () => ci.run(found));
        const failed = run.jobs.filter((job) => FAILED.has(job.conclusion ?? '') && !GATHERING.has(job.name));

        if (failed.length > 0) {
            const logs = await Promise.all(failed.map(async (job) => `== ${job.name}\n${await logOf(ci, job)}`));
            const open = run.jobs.filter((job) => job.status !== 'completed').length;

            const state = run.status === 'completed' ? `ended with ${run.conclusion}` : `failed (jobs still running: ${open})`;

            return { ok: false, text: [`Run ${id} ${state}: ${run.url}`, ...logs].join('\n\n') };
        }

        if (run.status === 'completed') {
            return { ok: run.conclusion === 'success', text: `Run ${id} ended with ${run.conclusion}: ${run.url}` };
        }

        await ci.pause();
    }
}

/* The end of what a job wrote before its cleanup, without the time in front of every line. */
export function failureLines(log: string, limit = LOG_LINES): string {
    const lines = log
        .split('\n')
        .map((line) => Bun.stripANSI(line).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /, ''))
        .filter((line) => line.trim() !== '');
    const last = lines.findLastIndex((line) => line.startsWith('##[error]'));

    return lines
        .slice(0, last === -1 ? undefined : last + 1)
        .slice(-limit)
        .join('\n');
}

async function gh(args: string[]): Promise<string> {
    const child = Bun.spawn(['gh', ...args], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);

    if (code !== 0) {
        throw new Error(`gh ${args.join(' ')} failed: ${stderr.trim()}`);
    }

    return stdout;
}

const github: Ci = {
    async runOf(commit) {
        const runs = JSON.parse(await gh(['run', 'list', '--workflow', 'ci.yml', '--commit', commit, '--limit', '1', '--json', 'databaseId'])) as Job[];

        return runs[0]?.databaseId ?? null;
    },
    async run(id) {
        return JSON.parse(await gh(['run', 'view', String(id), '--json', 'status,conclusion,url,jobs'])) as Run;
    },
    async log(job) {
        // `gh run view --log` refuses a run that is still going; the job's own log is there once the job ended.
        return failureLines(await gh(['api', '--allow-escape-sequences', `repos/{owner}/{repo}/actions/jobs/${job.databaseId}/logs`]));
    },
    pause: () => Bun.sleep(POLL_MS)
};

if (import.meta.main) {
    const commit = Bun.spawnSync(['git', 'rev-parse', '--verify', `${process.argv[2] ?? 'HEAD'}^{commit}`]);

    if (!commit.success) {
        console.error('Usage: bun run ci:watch [commit]');
        process.exit(1);
    }

    const outcome = await watchCi(commit.stdout.toString().trim(), github);
    console.log(outcome.text);
    process.exitCode = outcome.ok ? 0 : 1;
}
