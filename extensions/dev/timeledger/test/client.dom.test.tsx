import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { createTestHost, type TestHostOptions } from '@ruimte/extension/testing';
import { HOUR, pass, report, SHOP, startMachine, type Machine } from './machine';

afterEach(() => {
    setSystemTime();
});

async function workedAnHour(): Promise<Machine> {
    const machine = await startMachine();

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);
    await report(machine, 'a', 'idle');

    return machine;
}

function hostOn(machine: Machine, { answers, ...options }: TestHostOptions = {}) {
    return createTestHost({ project: SHOP, ...options, answers: { server: machine, ...answers } });
}

test('the panel shows the week and turns to another', async () => {
    const host = await hostOn(await workedAnHour());
    const panel = await host.render(host.panel('week'));

    expect(panel.text()).toContain('1:00');
    expect(panel.text()).toContain('Shop main');

    await panel.click(panel.container.querySelector('[aria-label="Previous week"]') ?? 'Previous week');
    await panel.until(() => panel.text().includes('No agent worked in these seven days.'));
    await panel.click('This week');
    await panel.until(() => panel.text().includes('Shop main'));
});

test('a person corrects an entry, and a time that is none is refused', async () => {
    const machine = await workedAnHour();
    const host = await hostOn(machine);
    const panel = await host.render(host.panel('week'));

    await panel.click(panel.container.querySelector('[aria-label="Correct Shop, main"]') ?? 'Correct');

    // `click` takes the first button that holds the words, and "Save as CSV…" holds them too.
    const save = () => panel.container.querySelector('form button[type="submit"]') ?? 'Save';

    await panel.type('Time worked', 'soon');
    await panel.click(save());

    expect(panel.text()).toContain('Write a time up to 24 hours');

    await panel.type('Time worked', '1:45');
    await panel.click(save());
    host.emit('ledger.changed');
    await panel.until(() => panel.text().includes('1:45') && panel.text().includes('corrected'));

    expect(await machine.call('totals', SHOP.id)).toMatchObject({ value: { all: 105 } });
});

test('a week goes to a file and to Output', async () => {
    const published: unknown[] = [];
    const host = await hostOn(await workedAnHour(), {
        answers: {
            saveFile: '/home/someone/hours.csv',
            'artifacts.publish': (files, options) => {
                published.push(
                    files.map(({ name }) => name),
                    options?.key
                );

                return { artifact: { id: 'x', title: 'Hours', kind: 'report', key: 'x', createdAt: 0 }, version: { id: 'v', number: 1 }, existing: false };
            }
        }
    });
    const panel = await host.render(host.panel('week'));

    await panel.click('Save as CSV…');
    await panel.until(() => host.saved.length === 1);

    expect(new TextDecoder().decode(host.saved[0]?.bytes)).toContain('2026-12-21,Shop,main,1:00,1:00');
    expect(host.toasts[0]).toMatchObject({ state: 'done', announced: true });

    await panel.click('Publish to Output');
    await panel.until(() => host.notifications.some(({ text }) => text === 'The week is in Output'));

    expect(published).toEqual([['hours-2026-12-21.md', 'hours-2026-12-21.csv'], 'hours-2026-12-21']);
});

test('says why a file cannot be saved in a browser', async () => {
    const host = await hostOn(await workedAnHour());
    const panel = await host.render(host.panel('week'));

    await panel.click('Save as CSV…');
    await panel.until(() => host.toasts[0]?.state === 'failed');

    expect(host.toasts[0]?.text).toContain('desktop app');
});

test('an empty week and hours that cannot be read say so', async () => {
    const empty = await hostOn(await startMachine(), { language: 'nl' });
    const panel = await empty.render(empty.panel('week'));

    expect(panel.text()).toContain('Geen uren in deze week');

    let broken = true;
    const failing = await createTestHost({
        answers: {
            server: {
                week: () => {
                    if (broken) {
                        throw new Error('The disk is full');
                    }

                    return { from: '2026-12-21', today: '2026-12-21', rows: [] };
                }
            }
        }
    });
    const failed = await failing.render(failing.panel('week'));

    expect(failed.text()).toContain('The disk is full');

    broken = false;
    await failed.click('Try again');
    await failed.until(() => failed.text().includes('No hours this week'));
});

test('the node shows the running total and follows it', async () => {
    const machine = await workedAnHour();
    const host = await hostOn(machine, { project: { ...SHOP, nodes: [{ id: 'n', extension: { type: 'total' } }] } });
    const node = await host.render(host.node('total'), { node: 'n' });

    expect(node.text()).toContain('1:00');
    expect(node.text()).toContain('worked on this project');

    await report(machine, 'a', 'running');
    await pass(machine, HOUR);
    host.emit('ledger.changed');
    await node.until(() => node.text().includes('2:00') && node.text().includes('and counting'));
});

test('a person turns the weekly summary on', async () => {
    const machine = await startMachine();
    const host = await hostOn(machine);
    const settings = await host.render(await settingsPage(host.definitions));

    await settings.click(settings.container.querySelector('[role="switch"]') ?? 'Send a weekly summary');

    expect(await machine.call('summary')).toEqual({ ok: true, value: { enabled: true, weekday: 5, time: '17:00' } });
});

async function settingsPage(definitions: { kind: string; definition: { component?: () => Promise<{ default: React.ComponentType<never> }> } }[]) {
    const page = definitions.find(({ kind }) => /settings/i.test(kind))?.definition.component;

    if (page === undefined) {
        throw new Error(`No settings page among ${definitions.map(({ kind }) => kind).join(', ')}`);
    }

    return (await page()).default;
}
