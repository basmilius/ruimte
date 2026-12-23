import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createTestServer, refusal, type TestServer, type TestServerOptions } from '@ruimte/extension/testing';
import type { Api } from '../server';
import { REPORT } from './report-fixture';

const PROJECT = { id: 'shop', folder: '/work/shop' };
const CART = "describe('cart', () => {\n    test('adds a line', () => {});\n\n\n    test('rounds \"up\" <half>', () => {});\n});\n";
const COMMIT = { hash: 'abc', shortHash: 'abc', subject: 'feat: cart', author: 'Someone', at: 1, refs: [] };

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

function serve(options: TestServerOptions = {}): Promise<TestServer<Api>> {
    return createTestServer<Api>({
        project: { ...PROJECT, name: 'Shop' },
        files: { 'src/cart.test.ts': CART, 'src/cart.ts': '', 'src/mail.test.ts': '' },
        ...options,
        answers: { 'git.log': () => [COMMIT], ...options.answers }
    });
}

function scriptOf(machine: TestServer<Api>): string {
    const typed = machine.terminals.at(-1)?.written.findLast((text) => text.startsWith('sh ')) ?? '';

    return typed.slice("sh '".length, -"'\n".length);
}

/** Leaves what the script of a run leaves, and lets the server part look. */
async function end(machine: TestServer<Api>, run: { report?: string; output?: string; exit: number }): Promise<void> {
    const folder = dirname(scriptOf(machine));

    if (run.report !== undefined) {
        writeFileSync(join(folder, 'report.xml'), run.report);
    }

    writeFileSync(join(folder, 'output.txt'), run.output ?? '');
    writeFileSync(join(folder, 'exit'), `${run.exit}\n`);
    jest.advanceTimersByTime(1000);

    for (let turn = 0; turn < 50; turn++) {
        await Promise.resolve();
    }
}

async function overview(machine: TestServer<Api>) {
    const answer = await machine.call('overview', PROJECT);

    if (!answer.ok) {
        throw new Error(answer.error.message);
    }

    return answer.value;
}

async function ranAll(options: TestServerOptions = {}): Promise<TestServer<Api>> {
    const machine = await serve(options);

    expect(await machine.call('run', PROJECT, { kind: 'all' })).toEqual({ ok: true, value: null });
    await end(machine, { report: REPORT, exit: 1 });

    return machine;
}

test('lists the test files of a project before anything ran', async () => {
    expect(await overview(await serve())).toEqual({
        files: ['src/cart.test.ts', 'src/mail.test.ts'],
        truncated: false,
        results: [],
        running: null,
        last: null,
        terminal: null
    });
});

test('a run types into a terminal of its own, keeps the results and fills Problems', async () => {
    const machine = await serve();

    await machine.call('run', PROJECT, { kind: 'all' });

    expect((await overview(machine)).running?.scope).toEqual({ kind: 'all' });
    expect(readFileSync(scriptOf(machine), 'utf8')).toContain('bun test --reporter=junit');

    await end(machine, { report: REPORT, exit: 1 });

    const { running, last, results } = await overview(machine);

    expect(running).toBeNull();
    expect(last).toMatchObject({ outcome: 'done', exitCode: 1 });
    expect(results).toHaveLength(5);
    expect(machine.problems).toMatchObject([
        {
            source: 'tests',
            files: [
                { path: 'src/cart.test.ts', problems: [{ line: 7, severity: 'error' }] },
                { path: 'src/mail.test.ts', problems: [{ line: 4, message: 'sends: No route' }] }
            ]
        }
    ]);
    expect(machine.emitted.at(-1)).toEqual({ name: 'results.changed', payload: { project: 'shop', failing: 2 } });
});

test('the next run uses the same terminal, and only one run goes at a time', async () => {
    const machine = await ranAll();

    await machine.call('run', PROJECT, { kind: 'file', path: 'src/cart.test.ts' });

    expect(machine.terminals).toHaveLength(1);
    expect(machine.terminals[0]?.written).toHaveLength(2);
    expect(await machine.call('run', PROJECT, { kind: 'all' })).toMatchObject({ ok: false, error: { message: 'error.running' } });
});

test('opens another terminal once the first one ended', async () => {
    const machine = await ranAll();
    const [first] = machine.terminals;

    if (first !== undefined) {
        first.stopped = true;
    }

    await machine.call('run', PROJECT, { kind: 'all' });

    expect(machine.terminals).toHaveLength(2);
});

test('runs the test at a line of the editor with the command of the project', async () => {
    const machine = await serve();

    machine.setProjectSetting('command', 'check {files} {name} --out {report}');
    machine.setProjectSetting('nameFlag', '--only');
    await machine.call('runAt', PROJECT, 'src/cart.test.ts', 3);

    expect(readFileSync(scriptOf(machine), 'utf8')).toContain("check './src/cart.test.ts' --only 'adds a line' --out");
    expect(await (await serve()).call('runAt', PROJECT, 'src/mail.test.ts', 1)).toMatchObject({ error: { message: 'error.noTestHere' } });
});

test('a command that breaks off says so and keeps the earlier results', async () => {
    const machine = await ranAll();

    await machine.call('run', PROJECT, { kind: 'all' });
    await end(machine, { output: '\u001b[31mcheck: not found\u001b[0m\n', exit: 127 });

    const { last, results } = await overview(machine);

    expect(last).toMatchObject({ outcome: 'broken', exitCode: 127, tail: 'check: not found' });
    expect(results).toHaveLength(5);
});

test('stop interrupts the command and forgets its end', async () => {
    const machine = await serve();

    await machine.call('run', PROJECT, { kind: 'all' });
    await machine.call('stop', PROJECT);

    expect(machine.terminals[0]?.written.at(-1)).toBe('\u0003');

    await end(machine, { report: REPORT, exit: 1 });

    expect(await overview(machine)).toMatchObject({ results: [], running: null, last: { outcome: 'stopped' } });
});

test('a run without a report in its command starts nothing', async () => {
    const machine = await serve();

    machine.setProjectSetting('command', 'check');

    expect(await machine.call('run', PROJECT, { kind: 'all' })).toMatchObject({ error: { message: 'error.noReport' } });
    expect(machine.terminals).toEqual([]);
});

test('a new server part brings back the results and their problems', async () => {
    const first = await ranAll();
    const again = await serve({ storage: { ...first.storage } });

    again.fire('project.opened', { project: { ...PROJECT, name: 'Shop' } });

    expect((await overview(again)).results).toHaveLength(5);
    expect(again.problems[0]?.files).toHaveLength(2);
    expect(again.emitted.at(-1)).toMatchObject({ payload: { failing: 2 } });
});

test('marks a failing test where it stands now', async () => {
    const machine = await ranAll();

    expect(await machine.call('marks', '/work/shop/src/cart.test.ts')).toEqual({ ok: true, value: [5] });

    machine.writeFile('src/cart.test.ts', `\n\n${CART}`);

    expect(await machine.call('marks', '/work/shop/src/cart.test.ts')).toEqual({ ok: true, value: [7] });
    expect(await machine.call('marks', '/elsewhere/a.test.ts')).toEqual({ ok: true, value: [] });
});

test('a brief for an agent holds the output and what changed', async () => {
    const machine = await ranAll({
        answers: {
            'git.status': () => ({
                repository: true,
                root: '/work/shop',
                branch: 'main',
                upstream: null,
                ahead: 0,
                behind: 0,
                files: [{ path: 'src/cart.ts', state: 'unstaged', status: 'M', added: 1, deleted: 1, binary: false }],
                truncated: false
            }),
            'git.diff': (path) => ({ path, diff: '-Math.round(total)\n+Math.floor(total)', added: 1, deleted: 1, binary: false, kind: 'update' })
        }
    });
    const brief = await machine.call('brief', PROJECT, 'src/cart.test.ts > cart > totals > rounds "up" <half>');

    expect(brief).toMatchObject({ ok: true, value: { title: 'rounds "up" <half>' } });
    expect(brief.ok && brief.value.prompt).toContain('Received: 1');
    expect(brief.ok && brief.value.prompt).toContain('+Math.floor(total)');
});

test('a brief outside a repository still holds the output', async () => {
    const machine = await ranAll({
        answers: {
            'git.log': () => {
                throw refusal('refused', 'Not a repository');
            }
        }
    });
    const brief = await machine.call('brief', PROJECT, 'src/mail.test.ts > sends #2');

    expect(brief.ok && brief.value.prompt).toContain('No route');
    expect(brief.ok && brief.value.prompt).toContain('no changes');
});

test('agents read which tests fail', async () => {
    expect(await (await serve()).tool('failures').run()).toStartWith('No tests have run');

    const tool = (await ranAll()).tool('failures');

    expect(await tool.run()).toStartWith('2 of 5 tests fail.');
    expect(await tool.run()).toContain('src/cart.test.ts:7');
    expect(await tool.run({ file: 'src/mail.test.ts' })).not.toContain('cart');
    expect(await tool.run({ file: 'src/other.test.ts' })).toContain('no results for src/other.test.ts');
});
