import type { FileProblems } from '@ruimte/extension/server';
import { patternOf } from './command';
import type { Bench, Scope, TestResult } from './types';

const MAX_PROBLEMS_PER_FILE = 200;
const MAX_PROBLEM_FILES = 500;
const MAX_TOLD = 25;
const MAX_TOLD_OUTPUT = 1500;

export function failuresOf(results: readonly TestResult[]): TestResult[] {
    return results.filter((result) => result.state === 'failed');
}

function belongsTo(scope: Scope, result: TestResult): boolean {
    if (scope.kind === 'all') {
        return true;
    }

    if (result.file !== scope.path) {
        return false;
    }

    return scope.kind === 'file' || new RegExp(patternOf(scope.name)).test([...result.suites, result.name].join(' '));
}

/** Puts what a run reported in place of what was known of the same tests, and leaves the rest. */
export function mergeResults(known: readonly TestResult[], reported: readonly TestResult[], scope: Scope, commit: string | null): TestResult[] {
    const before = new Map(known.map((result) => [result.id, result]));

    const fresh = reported
        .filter((result) => belongsTo(scope, result))
        .map((result) => ({
            ...result,
            passedAt: result.state === 'passed' ? commit : (before.get(result.id)?.passedAt ?? null)
        }));

    return [...known.filter((result) => !belongsTo(scope, result)), ...fresh].toSorted(
        (left, right) => left.file.localeCompare(right.file) || (left.line ?? 0) - (right.line ?? 0)
    );
}

/** What Problems shows. A file that failed before and no longer does is there without problems, which clears it. */
export function problemsOf(results: readonly TestResult[], before: readonly TestResult[]): FileProblems[] {
    const byFile = new Map<string, TestResult[]>(failuresOf(before).map((result) => [result.file, []]));

    for (const failure of failuresOf(results).filter(({ file }) => file !== '')) {
        byFile.set(failure.file, [...(byFile.get(failure.file) ?? []), failure]);
    }

    return [...byFile]
        .toSorted(([, left], [, right]) => left.length - right.length)
        .slice(0, MAX_PROBLEM_FILES)
        .map(([path, failures]) => ({
            path,
            problems: failures.slice(0, MAX_PROBLEMS_PER_FILE).map((failure) => ({
                line: Math.max(1, failure.failedAt ?? failure.line ?? 1),
                severity: 'error',
                message: `${[...failure.suites, failure.name].join(' > ')}: ${failure.message ?? ''}`.trim()
            }))
        }));
}

function told(failure: TestResult): string {
    const line = failure.failedAt ?? failure.line;
    const place = line === null ? failure.file : `${failure.file}:${line}`;

    return `## ${[...failure.suites, failure.name].join(' > ')}\n${place}\n${(failure.output ?? '').slice(0, MAX_TOLD_OUTPUT)}`;
}

/** The answer of the agent tool. */
export function tellFailures(bench: Bench, file: string | undefined): string {
    const running = bench.running === null ? '' : ' A run is going on now, so this may change.';

    if (bench.last === null) {
        return `No tests have run in this project yet. Ask the person to run them in the Testbench panel.${running}`;
    }

    const results = file === undefined ? bench.results : bench.results.filter((result) => result.file === file.replace(/^\.\//, ''));
    const failures = failuresOf(results);
    const at = new Date(bench.last.finishedAt).toISOString();
    const broken = bench.last.outcome === 'broken' ? `\nThe last run broke off with exit code ${bench.last.exitCode}:\n${bench.last.tail}` : '';

    if (results.length === 0) {
        return `Testbench has no results${file === undefined ? '' : ` for ${file}`}. The last run ended ${at}.${running}${broken}`;
    }

    const more = failures.length > MAX_TOLD ? `\n\n${failures.length - MAX_TOLD} more fail. Name a file to read those.` : '';

    return [`${failures.length} of ${results.length} tests fail. The last run ended ${at}.${running}${broken}`, ...failures.slice(0, MAX_TOLD).map(told)]
        .join('\n\n')
        .concat(more);
}
