import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { BLOG, chatState, HOUR, MINUTE, pass, report, rowsOf, SHOP, sleep, startMachine, statusOn, turn } from './machine';

afterEach(() => {
    setSystemTime();
});

test('counts an agent from the moment it works until it stops, under the branch', async () => {
    const machine = await startMachine();

    await pass(machine, 10 * MINUTE);
    await report(machine, 'a', 'running');
    await pass(machine, HOUR);
    await report(machine, 'a', 'needsYou');
    await pass(machine, HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);
});

test('counts a minute once for two agents on one branch', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await report(machine, 'b', 'running');
    await pass(machine, 30 * MINUTE);
    await report(machine, 'a', 'idle');
    await pass(machine, 30 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);
});

test('divides a minute between two projects at work at once', async () => {
    const machine = await startMachine();

    machine.fire('project.opened', { project: BLOG });
    await turn();
    await report(machine, 'a', 'running');
    await report(machine, 'b', 'running', BLOG.id);
    await pass(machine, HOUR);
    await report(machine, 'b', 'stopped', BLOG.id);
    await pass(machine, HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Blog - 30', '2026-12-21 Shop main 90']);
});

test('puts an agent in a worktree under its branch, and follows a checkout', async () => {
    let branch = 'main';
    const machine = await startMachine({
        answers: {
            'git.status': () => statusOn(branch),
            'worktrees.list': () => [
                { branch: 'feat/cart', repository: null, path: '/worktrees/cart', nodes: [{ id: 'b' }], from: 'main', changed: 0, untracked: 0, ahead: 0 }
            ]
        }
    });

    await report(machine, 'b', 'running');
    await pass(machine, 10 * MINUTE);
    await report(machine, 'b', 'idle');
    await report(machine, 'a', 'running');
    await pass(machine, 10 * MINUTE);
    branch = 'fix/tax';
    machine.fire('git.changed', { project: { id: SHOP.id }, paths: null });
    await turn();
    await pass(machine, 10 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop feat/cart 10', '2026-12-21 Shop fix/tax 10', '2026-12-21 Shop main 10']);
});

test('counts nothing while the machine sleeps, and goes on after it', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await pass(machine, 20 * MINUTE);
    sleep(8 * HOUR);
    await pass(machine, 20 * MINUTE + 30_000);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 40']);
});

test('divides work over midnight between the two days', async () => {
    const machine = await startMachine({}, new Date(2026, 11, 21, 23, 30));

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 30', '2026-12-22 Shop main 30']);
});

test('keeps the hours over a restart and picks up a chat that still works', async () => {
    const before = await startMachine();

    await report(before, 'a', 'running');
    await pass(before, 20 * MINUTE);

    const after = await startMachine(
        {
            storage: before.storage,
            answers: {
                'chats.list': () => [
                    { id: 'a', provider: 'claude', status: 'running', model: null, cwd: SHOP.folder },
                    { id: 'b', provider: 'claude', status: 'idle', model: null, cwd: SHOP.folder }
                ]
            }
        },
        new Date(2026, 11, 21, 10, 20)
    );

    await pass(after, 10 * MINUTE);

    expect(await rowsOf(after)).toEqual(['2026-12-21 Shop main 30']);
});

test('does not start a chat that stopped while it was looked up', async () => {
    let answer = (): void => undefined;
    const asked = new Promise<void>((resolve) => {
        answer = resolve;
    });
    const machine = await startMachine({
        answers: {
            'chats.list': async () => {
                await asked;

                return [{ id: 'a', provider: 'claude', status: 'running', model: null, cwd: SHOP.folder }];
            }
        }
    });

    await report(machine, 'a', 'idle');
    answer();
    await turn();
    await pass(machine, 10 * MINUTE);

    expect(await rowsOf(machine)).toEqual([]);
});

test('leaves out a chat that only has a command running', async () => {
    let working = true;
    const machine = await startMachine({
        answers: {
            'chats.inspect': ({ id }) => chatState(id, { working, background: 1 })
        }
    });

    await report(machine, 'a', 'running');
    await pass(machine, 10 * MINUTE);
    working = false;
    await pass(machine, HOUR);
    working = true;
    await pass(machine, 10 * MINUTE);

    // Each change shows at the next look, half a minute later: one end too late and one start too late.
    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 20']);
});

test('stops for a terminal that is removed', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await pass(machine, 10 * MINUTE);
    machine.fire('node.removed', { project: { id: SHOP.id }, node: { id: 'a' } });
    await pass(machine, HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 10']);
});

test('keeps a correction, adds later work to it and goes back to what was counted', async () => {
    const machine = await startMachine();
    const entry = { project: SHOP.id, branch: 'main', day: '2026-12-21' };

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);

    expect(await machine.call('correct', entry, 45)).toMatchObject({ ok: true });
    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 45']);

    await pass(machine, 15 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);

    await machine.call('correct', entry, null);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 75']);
    expect(await machine.call('correct', { ...entry, day: '2026-12-20' }, 5)).toMatchObject({ ok: false });
    expect(await machine.call('correct', entry, 25 * 60)).toMatchObject({ ok: false });
});

test('says the totals of a project', async () => {
    const machine = await startMachine({}, new Date(2026, 11, 20, 12));

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);
    await report(machine, 'a', 'idle');
    sleep(20 * HOUR);
    await report(machine, 'a', 'running');
    await pass(machine, 30 * MINUTE);

    expect(await machine.call('totals', SHOP.id)).toEqual({ ok: true, value: { all: 90, week: 30, today: 30, running: true } });
});

test('tells an agent the hours of its own project', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await pass(machine, 65 * MINUTE);

    expect(await machine.tool('hours').run()).toBe('2026-12-21\tmain\t1:05');
    expect(await machine.tool('hours').run({ week: '2026-12-14' })).toContain('No hours');
    expect(await machine.tool('hours').run({}, { project: BLOG })).toContain('No hours');
    expect(await machine.tool('hours').run({ week: 'last' })).toContain('2026-12-21');
});

test('sends the summary once, at the time the person picked', async () => {
    const machine = await startMachine();
    const sent = () => machine.asked.filter(({ method }) => method === 'notifications.send');

    await machine.call('saveSummary', { enabled: true, weekday: 1, time: '11:00' });
    await report(machine, 'a', 'running');
    await pass(machine, HOUR);

    expect(sent()).toEqual([]);

    await pass(machine, 2 * HOUR);

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
        result: { ok: true },
        args: [{ title: { t: 'summary.title', values: { total: '2:00' } }, body: 'Shop 2:00', opens: { id: 'view-1' } }]
    });
});

test('sends a summary that came due during sleep, and none the person did not ask for', async () => {
    const machine = await startMachine();
    const sent = () => machine.asked.filter(({ method }) => method === 'notifications.send').length;

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);
    await report(machine, 'a', 'idle');
    await machine.call('saveSummary', { enabled: true, weekday: 1, time: '09:30' });
    await pass(machine, MINUTE);

    expect(sent()).toBe(0);

    await machine.call('saveSummary', { enabled: true, weekday: 1, time: '17:00' });
    sleep(20 * HOUR);
    await pass(machine, MINUTE);

    expect(sent()).toBe(1);
    expect(await machine.call('saveSummary', { enabled: true, weekday: 1, time: '25:00' })).toMatchObject({ ok: false });
});
