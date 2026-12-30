import { describe, expect, test } from 'bun:test';
import { failureLines, watchCi, type Ci, type Job, type Run } from './watch-ci.ts';

function job(name: string, conclusion: string | null): Job {
    return { databaseId: 1, name, status: conclusion === null ? 'in_progress' : 'completed', conclusion };
}

function fakeCi(runs: readonly Run[], id: number | null = 7): Ci & { pauses: number } {
    const state = { pauses: 0 };

    return Object.assign(state, {
        runOf: async () => id,
        run: async () => runs[Math.min(state.pauses, runs.length - 1)]!,
        log: async (failed: Job) => `log of ${failed.name}`,
        async pause() {
            state.pauses++;
        }
    });
}

function run(status: string, conclusion: string | null, jobs: readonly Job[]): Run {
    return { status, conclusion, url: 'https://ci/7', jobs };
}

describe('watchCi', () => {
    test('ends at the first failed job, with its log, while the others go on', async () => {
        const ci = fakeCi([
            run('in_progress', null, [job('verify', null), job('dom', null)]),
            run('in_progress', null, [job('verify', 'failure'), job('dom', null)])
        ]);

        expect(await watchCi('abc', ci)).toEqual({ ok: false, text: 'Run 7 failed (jobs still running: 1): https://ci/7\n\n== verify\nlog of verify' });
        expect(ci.pauses).toBe(1);
    });

    test('names the failed job and its run also when there is no log', async () => {
        const ci = fakeCi([run('in_progress', null, [job('verify', 'failure')])]);
        ci.log = () => Promise.reject(new Error('HTTP 404'));

        expect(await watchCi('abc', ci)).toEqual({ ok: false, text: 'Run 7 failed (jobs still running: 0): https://ci/7\n\n== verify\nNo log: HTTP 404' });
    });

    test('passes only once the whole run did, and skipped jobs are no failure', async () => {
        const ci = fakeCi([
            run('in_progress', null, [job('verify', 'success'), job('docker', 'skipped'), job('dom', null)]),
            run('completed', 'success', [job('verify', 'success'), job('docker', 'skipped'), job('dom', 'success')])
        ]);

        expect((await watchCi('abc', ci)).ok).toBe(true);
        expect(ci.pauses).toBe(1);
    });

    test('a canceled run is no pass, and no failed job either', async () => {
        const canceled = run('completed', 'cancelled', [job('verify', 'cancelled'), job('CI checks', 'failure')]);

        expect(await watchCi('abc', fakeCi([canceled]))).toEqual({ ok: false, text: 'Run 7 ended with cancelled: https://ci/7' });
    });

    test('a job that failed before the run was canceled still shows its log', async () => {
        const { text } = await watchCi('abc', fakeCi([run('completed', 'cancelled', [job('verify', 'failure'), job('build', 'cancelled')])]));

        expect(text).toStartWith('Run 7 ended with cancelled: https://ci/7');
        expect(text).toContain('== verify');
        expect(text).not.toContain('== build');
    });

    test('one request that fails does not end the watch, and a connection that stays down does', async () => {
        const ci = fakeCi([run('completed', 'success', [])]);
        const passing = ci.run;

        ci.run = async (id) => (ci.pauses < 2 ? Promise.reject(new Error('offline')) : passing(id));
        expect((await watchCi('abc', ci)).ok).toBe(true);

        ci.runOf = async () => (ci.pauses < 4 ? Promise.reject(new Error('offline')) : 7);
        expect((await watchCi('abc', ci)).ok).toBe(true);

        ci.run = () => Promise.reject(new Error('offline'));
        await expect(watchCi('abc', ci)).rejects.toThrow('offline');
    });

    test('gives up on a commit that never gets a run', async () => {
        expect(await watchCi('abc', fakeCi([], null))).toEqual({ ok: false, text: 'abc has no ci.yml run.' });
    });
});

test('a log ends at its last error, without times and colors', () => {
    const log =
        '2026-12-25T21:03:41.6980230Z \u001b[31mexpected 1\u001b[0m\n2026-12-25T21:03:42.0Z ##[error]Process completed with exit code 1.\n2026-12-25T21:03:43.0Z Cleaning up\n';

    expect(failureLines(log)).toBe('expected 1\n##[error]Process completed with exit code 1.');
});
