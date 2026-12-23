import { describe, expect, test } from 'bun:test';
import { commandFor, scriptFor } from '../server/command';
import { parseReport } from '../server/report';
import { mergeResults, problemsOf } from '../server/results';
import { declarationAt, lineOfTest } from '../server/source';
import { REPORT } from './report-fixture';

const FOLDER = '/work/shop';

describe('the report', () => {
    test('reads the file, suites, state, line and output of each test', () => {
        const results = parseReport(REPORT, FOLDER);

        expect(results?.map(({ id, state }) => [id, state])).toEqual([
            ['src/cart.test.ts > cart > adds a line', 'passed'],
            ['src/cart.test.ts > cart > totals > rounds "up" <half>', 'failed'],
            ['src/cart.test.ts > cart > totals > later', 'skipped'],
            ['src/mail.test.ts > sends', 'passed'],
            ['src/mail.test.ts > sends #2', 'failed']
        ]);
        expect(results?.[1]).toMatchObject({
            suites: ['cart', 'totals'],
            line: 5,
            durationMs: 12,
            message: 'Expected: 2\nReceived: 1',
            failedAt: 7
        });
    });

    test('takes absolute paths, CDATA and colors, and a file named only by its suite', () => {
        const results = parseReport(
            `<testsuite name="${FOLDER}/a.test.ts"><testcase name="x"><error><![CDATA[\u001b[31mno <b> & c\u001b[0m\nat a.test.ts:9:1]]></error></testcase></testsuite>`,
            FOLDER
        );

        expect(results).toMatchObject([{ id: 'a.test.ts > x', state: 'failed', message: 'no <b> & c', output: 'no <b> & c\nat a.test.ts:9:1', failedAt: 9 }]);
    });

    test('answers null for a report that is cut off, empty or something else', () => {
        expect(parseReport(REPORT.slice(0, 400), FOLDER)).toBeNull();
        expect(parseReport('', FOLDER)).toBeNull();
        expect(parseReport('<html></html>', FOLDER)).toBeNull();
        expect(parseReport('1 pass, 0 fail', FOLDER)).toBeNull();
    });

    test('a file without tests is a report without results', () => {
        expect(parseReport('<testsuites><testsuite name="a.test.ts" /></testsuites>', FOLDER)).toEqual([]);
    });
});

describe('what a run changes', () => {
    const known = parseReport(REPORT, FOLDER) ?? [];

    test('a run of one file leaves the others', () => {
        const fresh = parseReport('<testsuite name="src/mail.test.ts" file="src/mail.test.ts"><testcase name="sends" /></testsuite>', FOLDER) ?? [];
        const merged = mergeResults(known, fresh, { kind: 'file', path: 'src/mail.test.ts' }, 'abc');

        expect(merged.filter((result) => result.file === 'src/mail.test.ts')).toMatchObject([{ name: 'sends', state: 'passed', passedAt: 'abc' }]);
        expect(merged.filter((result) => result.file === 'src/cart.test.ts')).toHaveLength(3);
    });

    test('a run of one test ignores what it skipped, and remembers where a test last passed', () => {
        const passed = mergeResults([], known, { kind: 'all' }, 'abc');
        const report = REPORT.replace(
            '<testcase name="adds a line" time="0.001" line="3" />',
            '<testcase name="adds a line"><failure message="no" /></testcase>'
        );
        const merged = mergeResults(passed, parseReport(report, FOLDER) ?? [], { kind: 'test', path: 'src/cart.test.ts', name: 'adds a line' }, 'def');

        expect(merged.find((result) => result.name === 'adds a line')).toMatchObject({ state: 'failed', passedAt: 'abc' });
        expect(merged.find((result) => result.name === 'later')?.state).toBe('skipped');
        expect(merged).toHaveLength(5);
    });

    test('a file that no longer fails is cleared from the problems', () => {
        expect(problemsOf([], known)).toEqual([
            { path: 'src/cart.test.ts', problems: [] },
            { path: 'src/mail.test.ts', problems: [] }
        ]);
    });
});

describe('the source of a test', () => {
    const source = [
        "describe('cart', () => {",
        "    test('adds', () => {",
        '        run();',
        '    });',
        '',
        '    it.each(rows)(',
        '        "takes %s \\"now\\"",',
        '    );',
        '});'
    ].join('\n');

    test('finds the test or suite around a line', () => {
        expect(declarationAt(source, 1)).toEqual({ kind: 'suite', name: 'cart', line: 1 });
        expect(declarationAt(source, 3)).toEqual({ kind: 'test', name: 'adds', line: 2 });
        expect(declarationAt(source, 7)).toEqual({ kind: 'test', name: 'takes %s "now"', line: 6 });
        expect(declarationAt('const a = 1;', 1)).toBeNull();
    });

    test('follows a test that moved', () => {
        expect(lineOfTest(`\n\n${source}`, 'adds', 2)).toBe(4);
        expect(lineOfTest(source, 'gone', 2)).toBe(2);
    });
});

describe('the command', () => {
    const template = 'check {files} {name} --out={report}';

    test('fills in the scope, and quotes what a shell would read', () => {
        expect(commandFor(template, '-t', { kind: 'all' }, '/tmp/r.xml')).toBe("check --out='/tmp/r.xml'");
        expect(commandFor(template, '-t', { kind: 'file', path: "it's.test.ts" }, '/tmp/r.xml')).toBe("check './it'\\''s.test.ts' --out='/tmp/r.xml'");
        expect(commandFor(template, '-t', { kind: 'test', path: 'a.test.ts', name: 'costs $5 for %s' }, '/r')).toBe(
            "check './a.test.ts' -t 'costs \\$5 for .*' --out='/r'"
        );
    });

    test('says which part it misses', () => {
        expect(() => commandFor('check', '-t', { kind: 'all' }, '/r')).toThrow('error.noReport');
        expect(() => commandFor('check {report}', '-t', { kind: 'file', path: 'a' }, '/r')).toThrow('error.noFiles');
        expect(() => commandFor('check {files} {report}', '-t', { kind: 'test', path: 'a', name: 'b' }, '/r')).toThrow('error.noName');
    });

    test('the script moves the exit code in place last', () => {
        const script = scriptFor(FOLDER, 'check', { script: '/r/run.sh', report: '/r/report.xml', output: '/r/output.txt', exit: '/r/exit' });

        expect(script.trimEnd().split('\n').at(-1)).toBe("mv '/r/exit.part' '/r/exit'");
    });
});
