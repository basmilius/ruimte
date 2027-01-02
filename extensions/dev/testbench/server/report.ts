import type { TestResult } from './types';
import { parseXml, type XmlElement } from './xml';

const MAX_MESSAGE = 1000;
const MAX_OUTPUT = 6000;

interface Enclosing {
    readonly file: string | null;
    readonly suites: readonly string[];
}

export function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function relativeTo(folder: string, path: string): string {
    const slashed = path.replaceAll('\\', '/');
    const root = `${folder.replaceAll('\\', '/').replace(/\/$/, '')}/`;

    return slashed.startsWith(root) ? slashed.slice(root.length) : slashed.replace(/^\.\//, '');
}

export function resultId(file: string, suites: readonly string[], name: string): string {
    return [file, ...suites, name].join(' > ');
}

/** Terminal colors would show as noise in a panel and in a prompt. */
export function withoutColors(text: string): string {
    // eslint-disable-next-line no-control-regex
    return text.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '');
}

function numberOf(value: string | undefined): number | null {
    const parsed = value === undefined || value === '' ? Number.NaN : Number(value);

    return Number.isFinite(parsed) ? parsed : null;
}

function lineIn(file: string, output: string): number | null {
    const match = new RegExp(`${escapeRegExp(file)}:(\\d+)`).exec(output);

    return match === null ? null : Number(match[1]);
}

function resultOf(element: XmlElement, enclosing: Enclosing, folder: string): TestResult {
    const { attributes, children } = element;
    const file = attributes['file'] === undefined ? (enclosing.file ?? attributes['classname'] ?? '') : relativeTo(folder, attributes['file']);
    const name = attributes['name'] ?? '';
    const failure = children.find((child) => child.name === 'failure' || child.name === 'error');
    const skipped = children.some((child) => child.name === 'skipped');
    const seconds = numberOf(attributes['time']);
    const written = failure === undefined ? '' : withoutColors(failure.text).trim();
    const message = withoutColors(failure?.attributes['message'] ?? '').trim() || (written.split('\n')[0] ?? '');

    return {
        id: resultId(file, enclosing.suites, name),
        file,
        suites: enclosing.suites,
        name,
        line: numberOf(attributes['line']),
        state: failure !== undefined ? 'failed' : skipped ? 'skipped' : 'passed',
        durationMs: seconds === null ? null : seconds * 1000,
        message: failure === undefined ? null : message.slice(0, MAX_MESSAGE),
        output: failure === undefined ? null : (written || message).slice(0, MAX_OUTPUT),
        failedAt: lineIn(file, written),
        passedAt: null
    };
}

function collect(element: XmlElement, enclosing: Enclosing, folder: string, found: TestResult[]): void {
    if (element.name === 'testcase') {
        found.push(resultOf(element, enclosing, folder));

        return;
    }

    const named = element.name === 'testsuite' ? (element.attributes['name'] ?? '') : '';
    const path = element.attributes['file'];
    const file = path === undefined ? (enclosing.file ?? (named === '' ? null : relativeTo(folder, named))) : relativeTo(folder, path);
    const isFile = named === '' || relativeTo(folder, named) === file;
    const inside = { file, suites: isFile ? enclosing.suites : [...enclosing.suites, named] };

    for (const child of element.children) {
        collect(child, inside, folder, found);
    }
}

/** Two tests may share a name, such as the rows of a table, so the second gets a number. */
function numbered(results: readonly TestResult[]): TestResult[] {
    const seen = new Map<string, number>();

    return results.map((result) => {
        const count = (seen.get(result.id) ?? 0) + 1;

        seen.set(result.id, count);

        return count === 1 ? result : { ...result, id: `${result.id} #${count}` };
    });
}

/** The tests of a JUnit XML report in the order it lists them, or null for a file that is no whole report. */
export function parseReport(source: string, folder: string): TestResult[] | null {
    const root = parseXml(source);

    if (root === null || (root.name !== 'testsuites' && root.name !== 'testsuite')) {
        return null;
    }

    const found: TestResult[] = [];

    collect(root, { file: null, suites: [] }, folder, found);

    return numbered(found);
}
