import { expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { createTestServer, refusal, type TestServer, type TestServerOptions } from '@ruimte/extension/testing';
import type { Api } from '../server';
import { REPORT } from './report-fixture';

const PROJECT = { id: 'shop', name: 'Shop', folder: '/work/shop' };
const CART = "describe('cart', () => {\n    test('adds a line', () => {});\n\n\n    test('rounds \"up\" <half>', () => {});\n});\n";
const COMMIT = { hash: 'abc', shortHash: 'abc', subject: 'feat: cart', body: '', author: 'Someone', at: 1, refs: [] };

function serve(options: TestServerOptions = {}): Promise<TestServer<Api>> {
    return createTestServer<Api>({
        project: PROJECT,
        files: { 'src/cart.test.ts': CART, 'src/cart.ts': '', 'src/mail.test.ts': '' },
        ...options,
        answers: { 'git.log': () => ({ commits: [COMMIT], truncated: false }), ...options.answers }
    });
}

function commandOf(machine: TestServer<Api>): string {
    return machine.terminals.at(-1)?.command ?? '';
}

async function settle(): Promise<void> {
    for (let turn = 0; turn < 50; turn++) {
        await Promise.resolve();
    }
}

/** Leaves the report the command of a run leaves, and ends its terminal. */
async function end(machine: TestServer<Api>, run: { report?: string; exit: number | null }): Promise<void> {
    const report = /'([^']+\.xml)'/.exec(commandOf(machine))?.[1];
    const terminal = machine.terminals.at(-1);

    if (report === undefined || terminal === undefined) {
        throw new Error('Nothing runs');
    }

    if (run.report !== undefined) {
        writeFileSync(report, run.report);
    }

    machine.fire('terminal.exited', { project: PROJECT, terminal: { id: terminal.id }, exitCode: run.exit });
    await settle();
}

async function overview(machine: TestServer<Api>) {
    const answer = await machine.call('overview');

    if (!answer.ok) {
        throw new Error(answer.error.message);
    }

    return answer.value;
}

async function ranAll(options: TestServerOptions = {}): Promise<TestServer<Api>> {
    const machine = await serve(options);

    expect(await machine.call('run', { kind: 'all' })).toMatchObject({ ok: true });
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

test('a run is the command of a terminal of its own, keeps the results and fills Problems', async () => {
    const machine = await serve();

    await machine.call('run', { kind: 'all' });

    expect((await overview(machine)).running?.scope).toEqual({ kind: 'all' });
    expect(commandOf(machine)).toStartWith('bun test --reporter=junit');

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

test('the next run closes the terminal of the last one, and only one run goes at a time', async () => {
    const machine = await ranAll();
    const first = machine.terminals.at(-1)?.id;

    await machine.call('run', { kind: 'file', path: 'src/cart.test.ts' });

    expect(machine.asked.find((call) => call.method === 'terminals.close')?.args).toEqual([{ id: first }]);
    expect(await machine.call('run', { kind: 'all' })).toMatchObject({
        ok: false,
        error: { code: 'conflict', message: 'A run is still going. Stop it first.' }
    });
});

test('runs the test at a line of the editor with the command of the project', async () => {
    const machine = await serve();

    machine.setProjectSetting('command', 'check {files} {name} --out {report}');
    machine.setProjectSetting('nameFlag', '--only');
    await machine.call('runAt', 'src/cart.test.ts', 3);

    expect(commandOf(machine)).toStartWith("check './src/cart.test.ts' --only 'adds a line' --out");
    expect(await (await serve()).call('runAt', 'src/mail.test.ts', 1)).toMatchObject({ error: { code: 'not-found' } });
});

test('a command that breaks off says so and keeps the earlier results', async () => {
    const machine = await ranAll({ answers: { 'terminals.read': () => 'check: not found\n' } });

    await machine.call('run', { kind: 'all' });
    await end(machine, { exit: 127 });

    const { last, results } = await overview(machine);

    expect(last).toMatchObject({ outcome: 'broken', exitCode: 127, tail: 'check: not found' });
    expect(results).toHaveLength(5);
});

test('stop ends the command, and nothing it left is read', async () => {
    const machine = await serve();

    await machine.call('run', { kind: 'all' });
    await machine.call('stop');

    expect(machine.asked.some((call) => call.method === 'terminals.stop')).toBe(true);

    await end(machine, { report: REPORT, exit: null });

    expect(await overview(machine)).toMatchObject({ results: [], running: null, last: { outcome: 'stopped' } });
});

test('a run without a report in its command starts nothing', async () => {
    const machine = await serve();

    machine.setProjectSetting('command', 'check');

    expect(await machine.call('run', { kind: 'all' })).toMatchObject({ error: { code: 'refused' } });
    expect(machine.terminals).toEqual([]);
});

test('without a project in front nothing is answered', async () => {
    const machine = await serve();

    machine.callFrom(null);

    expect(await machine.call('overview')).toMatchObject({ error: { code: 'no-project' } });
});

test('a new server part brings back the results and their problems', async () => {
    const first = await ranAll();
    const again = await serve({ storage: { ...first.storage } });

    again.fire('project.opened', { project: PROJECT });

    expect((await overview(again)).results).toHaveLength(5);
    expect(again.problems[0]?.files).toHaveLength(2);
    expect(again.emitted.at(-1)).toMatchObject({ payload: { failing: 2 } });
});

test('marks a failing test where it stands now', async () => {
    const machine = await ranAll();

    expect(await machine.call('marks', 'src/cart.test.ts')).toEqual({ ok: true, value: [5] });

    machine.writeFile('src/cart.test.ts', `\n\n${CART}`);

    expect(await machine.call('marks', 'src/cart.test.ts')).toEqual({ ok: true, value: [7] });
    expect(await machine.call('marks', 'src/new.test.ts')).toEqual({ ok: true, value: [] });
});

test('a brief for an agent holds the output and what changed', async () => {
    const machine = await ranAll({
        answers: {
            'git.status': () => ({
                repository: true,
                live: true,
                root: '.',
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
    const brief = await machine.call('brief', 'src/cart.test.ts > cart > totals > rounds "up" <half>');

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
    const brief = await machine.call('brief', 'src/mail.test.ts > sends #2');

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
