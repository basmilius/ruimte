import { afterEach, expect, setSystemTime, test } from 'bun:test';
import type { ProjectAgent } from '@ruimte/extension/server';
import { agentThat, BLOG, HOUR, MINUTE, report, rowsOf, SHOP, startMachine, statusOn, turn, type Machine } from './machine';

afterEach(() => {
    setSystemTime();
});

test('counts an agent from the moment it works until it stops, under the branch', async () => {
    const machine = await startMachine();

    await machine.clock.advance(10 * MINUTE);
    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);
    await report(machine, 'a', 'needsYou');
    await machine.clock.advance(HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);
});

test('counts a minute once for two agents on one branch', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await report(machine, 'b', 'running');
    await machine.clock.advance(30 * MINUTE);
    await report(machine, 'a', 'idle');
    await machine.clock.advance(30 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);
});

test('divides a minute between two projects at work at once', async () => {
    const machine = await startMachine({ projects: [BLOG] });

    await report(machine, 'a', 'running');
    await report(machine, 'b', 'running', BLOG.id);
    await machine.clock.advance(HOUR);
    await report(machine, 'b', 'stopped', BLOG.id);
    await machine.clock.advance(HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Blog main 30', '2026-12-21 Shop main 90']);
});

test('puts an agent in a worktree under its branch, and follows a checkout', async () => {
    let branch = 'main';
    const machine = await startMachine({
        answers: {
            'git.status': () => statusOn(branch),
            'worktrees.list': () => ({
                worktrees: [
                    {
                        branch: 'feat/cart',
                        repository: '.',
                        absolutePath: '/worktrees/cart',
                        nodes: [{ id: 'b' }],
                        from: 'main',
                        changed: 0,
                        untracked: 0,
                        ahead: 0
                    }
                ],
                truncated: false
            })
        }
    });

    await report(machine, 'b', 'running');
    await machine.clock.advance(10 * MINUTE);
    await report(machine, 'b', 'idle');
    await report(machine, 'a', 'running');
    await machine.clock.advance(10 * MINUTE);
    branch = 'fix/tax';
    machine.fire('git.changed', { project: { id: SHOP.id }, paths: null });
    await turn();
    await machine.clock.advance(10 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop feat/cart 10', '2026-12-21 Shop fix/tax 10', '2026-12-21 Shop main 10']);
});

test('counts nothing while the machine sleeps, and goes on after it', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await machine.clock.advance(20 * MINUTE);
    machine.clock.sleep(8 * HOUR);
    await machine.clock.advance(20 * MINUTE + 30_000);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 40']);
});

test('divides work over midnight between the two days', async () => {
    const machine = await startMachine({}, new Date(2026, 11, 21, 23, 30));

    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 30', '2026-12-22 Shop main 30']);
});

test('keeps the hours over a restart and picks up an agent that still works', async () => {
    let agents: ProjectAgent[] = [];
    const machine = await startMachine({ answers: { 'agents.list': () => agents } });

    await report(machine, 'a', 'running');
    await machine.clock.advance(20 * MINUTE);

    agents = [agentThat('a', 'turn'), agentThat('b', null)];
    machine.clock.sleep(HOUR);
    await machine.restart();
    await turn();
    await machine.clock.advance(10 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 30']);
});

test('does not start an agent that stopped while it was looked up', async () => {
    let answer = (): void => undefined;
    const asked = new Promise<void>((resolve) => {
        answer = resolve;
    });
    const machine = await startMachine({
        answers: {
            'agents.list': async () => {
                await asked;

                return [agentThat('a', 'turn')];
            }
        }
    });

    await report(machine, 'a', 'idle');
    answer();
    await turn();
    await machine.clock.advance(10 * MINUTE);

    expect(await rowsOf(machine)).toEqual([]);
});

test('counts an agent whose sub-agents work, and none that only has a command running', async () => {
    const machine = await startMachine();
    const agent = { project: { id: SHOP.id }, node: { id: 'a' }, status: 'idle' } as const;

    machine.fire('agent.status', { ...agent, activity: 'delegating' });
    await turn();
    await machine.clock.advance(10 * MINUTE);
    machine.fire('agent.status', { ...agent, activity: 'background' });
    await turn();
    await machine.clock.advance(HOUR);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 10']);
});

test('keeps a correction, adds later work to it and goes back to what was counted', async () => {
    const machine = await startMachine();
    const entry = { project: SHOP.id, branch: 'main', day: '2026-12-21' };

    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);

    expect(await machine.call('correct', entry, 45)).toMatchObject({ ok: true });
    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 45']);

    await machine.clock.advance(15 * MINUTE);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 60']);

    await machine.call('correct', entry, null);

    expect(await rowsOf(machine)).toEqual(['2026-12-21 Shop main 75']);
    expect(await machine.call('correct', { ...entry, day: '2026-12-20' }, 5)).toMatchObject({ ok: false });
    expect(await machine.call('correct', entry, 25 * 60)).toMatchObject({ ok: false });
});

test('says the totals of the project in front', async () => {
    const machine = await startMachine({}, new Date(2026, 11, 20, 12));

    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);
    await report(machine, 'a', 'idle');
    machine.clock.sleep(20 * HOUR);
    await report(machine, 'a', 'running');
    await machine.clock.advance(30 * MINUTE);

    expect(await machine.call('totals')).toEqual({ ok: true, value: { all: 90, week: 30, today: 30, running: true } });

    machine.callFrom(BLOG);

    expect(await machine.call('totals')).toMatchObject({ value: { all: 0, running: false } });
});

test('tells an agent the hours of its own project', async () => {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await machine.clock.advance(65 * MINUTE);

    expect(await machine.tool('hours').run()).toBe('2026-12-21\tmain\t1:05');
    expect(await machine.tool('hours').run({ week: '2026-12-14' })).toContain('No hours');
    expect(await machine.tool('hours').run({}, { project: BLOG })).toContain('No hours');
    expect(await machine.tool('hours').run({ week: 'last' })).toContain('2026-12-21');
});

async function chooseSummary(machine: Machine, time: string): Promise<void> {
    machine.setSetting('summary', true);
    machine.setSetting('weekday', '1');
    machine.setSetting('time', time);
    await turn();
}

test('sends the summary once, at the time the person picked', async () => {
    const machine = await startMachine();
    const sent = () => machine.asked.filter(({ method }) => method === 'notifications.send');

    await chooseSummary(machine, '11:00');
    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);

    expect(sent()).toEqual([]);

    await machine.clock.advance(2 * HOUR);

    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
        result: { ok: true },
        args: [{ title: { t: 'summary.title', values: { total: '2:00' } }, body: 'Shop 2:00', opens: { panel: 'week' } }]
    });
});

test('sends a summary that came due during sleep, and none the person did not ask for', async () => {
    const machine = await startMachine();
    const sent = () => machine.asked.filter(({ method }) => method === 'notifications.send').length;

    await report(machine, 'a', 'running');
    await machine.clock.advance(HOUR);
    await report(machine, 'a', 'idle');
    await chooseSummary(machine, '09:30');
    await machine.clock.advance(MINUTE);

    expect(sent()).toBe(0);

    await chooseSummary(machine, '17:00');
    machine.clock.sleep(20 * HOUR);
    await machine.clock.advance(MINUTE);

    expect(sent()).toBe(1);
});
