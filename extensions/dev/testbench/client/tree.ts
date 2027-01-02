import type { TestResult, TestState } from '../server/types';

export interface Counts {
    readonly passed: number;
    readonly failed: number;
    readonly skipped: number;
}

export interface SuiteBranch {
    readonly kind: 'suite';
    readonly id: string;
    readonly name: string;
    readonly counts: Counts;
    readonly branches: readonly Branch[];
}

export interface TestLeaf {
    readonly kind: 'test';
    readonly id: string;
    readonly result: TestResult;
}

export type Branch = SuiteBranch | TestLeaf;

export interface FileBranch {
    readonly path: string;
    readonly counts: Counts;
    readonly branches: readonly Branch[];
}

export function countOf(results: readonly TestResult[]): Counts {
    const count = (state: TestState) => results.filter((result) => result.state === state).length;

    return { passed: count('passed'), failed: count('failed'), skipped: count('skipped') };
}

/** Null while nothing under it ran. */
export function stateOf(counts: Counts): TestState | null {
    if (counts.failed > 0) {
        return 'failed';
    }

    if (counts.passed > 0) {
        return 'passed';
    }

    return counts.skipped > 0 ? 'skipped' : null;
}

function groupBy(results: readonly TestResult[], keyOf: (result: TestResult) => string): Map<string, TestResult[]> {
    const groups = new Map<string, TestResult[]>();

    for (const result of results) {
        const key = keyOf(result);
        const group = groups.get(key);

        if (group === undefined) {
            groups.set(key, [result]);
        } else {
            group.push(result);
        }
    }

    return groups;
}

function branchesOf(results: readonly TestResult[], depth: number, above: string): Branch[] {
    const groups = groupBy(results, (result) => (result.suites.length > depth ? `suite:${result.suites[depth]}` : `test:${result.id}`));

    return [...groups.values()].flatMap((group): Branch[] => {
        const [first] = group;

        if (first === undefined) {
            return [];
        }

        const name = first.suites[depth];

        if (name === undefined) {
            return [{ kind: 'test', id: first.id, result: first }];
        }

        const id = `${above} > ${name}`;

        return [{ kind: 'suite', id, name, counts: countOf(group), branches: branchesOf(group, depth + 1, id) }];
    });
}

/** Every test file of the project, with what is known of its tests. A file that is gone still shows while it has results. */
export function treeOf(files: readonly string[], results: readonly TestResult[], failingOnly: boolean): FileBranch[] {
    const byFile = groupBy(results, (result) => result.file);
    const paths = [...new Set([...files, ...byFile.keys()])].toSorted((left, right) => left.localeCompare(right));

    return paths.flatMap((path) => {
        const own = byFile.get(path) ?? [];
        const shown = failingOnly ? own.filter((result) => result.state === 'failed') : own;

        return failingOnly && shown.length === 0 ? [] : [{ path, counts: countOf(own), branches: branchesOf(shown, 0, path) }];
    });
}
