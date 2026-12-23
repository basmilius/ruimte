import type { NodeRef } from '@ruimte/extension/server';

export type TestState = 'passed' | 'failed' | 'skipped';

export interface TestResult {
    /** The file, the suites and the name in one line, which is also how an agent reads it. */
    readonly id: string;

    /** Relative to the project folder. */
    readonly file: string;

    readonly suites: readonly string[];
    readonly name: string;
    readonly line: number | null;
    readonly state: TestState;
    readonly durationMs: number | null;
    readonly message: string | null;
    readonly output: string | null;

    /** The line in the test's own file its failure points at. */
    readonly failedAt: number | null;

    /** The commit the project was on when this test last passed. */
    readonly passedAt: string | null;
}

export type Scope =
    | { readonly kind: 'all' }
    | { readonly kind: 'file'; readonly path: string }
    | { readonly kind: 'test'; readonly path: string; readonly name: string };

export interface PendingRun {
    readonly id: string;

    /** Of the project, which the report writes its files under. */
    readonly folder: string;

    readonly scope: Scope;
    readonly startedAt: number;
}

export interface FinishedRun {
    readonly scope: Scope;
    readonly finishedAt: number;
    readonly durationMs: number;

    /** `broken` is a command that failed for another reason than a failing test. */
    readonly outcome: 'done' | 'stopped' | 'broken';

    readonly exitCode: number | null;

    /** The end of what a broken run printed. */
    readonly tail: string;
}

export interface Bench {
    readonly results: readonly TestResult[];
    readonly running: PendingRun | null;
    readonly last: FinishedRun | null;
    readonly terminal: NodeRef | null;
}

/** A project that has a folder, which its tests run in. */
export interface ProjectAt {
    readonly id: string;
    readonly folder: string;
}

export interface Overview extends Bench {
    readonly files: readonly string[];
    readonly truncated: boolean;
}

export interface Brief {
    readonly title: string;
    readonly prompt: string;
}

export interface Events {
    'results.changed': { project: string; failing: number };
}
