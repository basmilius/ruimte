import { formatAgo } from '@adecore/ui/format';
import type { WorktreeTests } from '@ruimte/contracts';
import i18next from 'i18next';

/* `old` is a pass on files that changed since; a failure stays one until a run says otherwise. */
export type TestsTone = 'passed' | 'failed' | 'old' | 'running' | 'waiting' | 'approval' | 'none';

export interface TestsReading {
    tone: TestsTone;
    text: string;
    /* What the line leaves out: when it ran, and what happened to the files since. */
    detail: string | null;
}

/* Whether the last run in the worktree failed, on whichever files; a run going on now has not said otherwise yet. */
export function testsFailed(tests: WorktreeTests | undefined): boolean {
    return tests?.result !== undefined && tests.result.exitCode !== 0;
}

function resultReading(result: NonNullable<WorktreeTests['result']>, now: number): TestsReading {
    const { name, exitCode, changed, commitsSince, endedAt } = result;
    const passed = exitCode === 0;
    const commit = result.commit.slice(0, 7);
    const ran = passed
        ? i18next.t('panels:worktree.tests.ran', { ago: formatAgo(now - endedAt) })
        : i18next.t('panels:worktree.tests.exitCode', { code: exitCode, ago: formatAgo(now - endedAt) });

    if (!changed) {
        return {
            tone: passed ? 'passed' : 'failed',
            text: i18next.t(passed ? 'panels:worktree.tests.passed' : 'panels:worktree.tests.failed', { name, commit }),
            detail: `${ran} ${i18next.t('panels:worktree.tests.unchanged')}`
        };
    }

    const tone = passed ? 'old' : 'failed';
    const detail = `${ran} ${i18next.t('panels:worktree.tests.outdated')}`;

    if (commitsSince === undefined) {
        return { tone, text: i18next.t(passed ? 'panels:worktree.tests.changedSincePassed' : 'panels:worktree.tests.changedSinceFailed', { name }), detail };
    }

    return {
        tone,
        text: i18next.t(passed ? 'panels:worktree.tests.passedCommitsAgo' : 'panels:worktree.tests.failedCommitsAgo', { name, count: commitsSince }),
        detail
    };
}

/* How the tests in a worktree stand, in one line and what it leaves out. A run still to come goes before the result it replaces. */
export function readTests({ pending, result }: WorktreeTests, now: number): TestsReading {
    const last = result === undefined ? null : resultReading(result, now);

    if (pending !== undefined) {
        return {
            tone: pending.state,
            text: i18next.t(`panels:worktree.tests.${pending.state}`, { name: pending.name }),
            detail: last === null ? null : i18next.t('panels:worktree.tests.before', { result: last.text })
        };
    }

    return last ?? { tone: 'none', text: i18next.t('panels:worktree.tests.none'), detail: i18next.t('panels:worktree.tests.noneDetail') };
}
