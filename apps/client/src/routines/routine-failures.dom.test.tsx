import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { zonedTime, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { act } from 'react';
import { reloadRoutineFailures, useRoutineFailures } from '@/state/routine-failures';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { button } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';
import { openRoutineRow, openRoutines, routinesButton, rowsUnder } from '../../testing/routines-panel';

const AMS = 'Europe/Amsterdam';
const MAIN = emptyCanvas();
const ATLAS = 'project-atlas';

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let routines: RoutineEntry[];

function run(runId: string, day: number, patch: Partial<RoutineRun> & Pick<RoutineRun, 'state'>): RoutineRun {
    const due = zonedTime(2026, 10, day, 3, 0, AMS);

    return { runId, routineId: 'backup', projectId: ATLAS, kind: 'scheduled', due, at: due, endedAt: due + 60_000, ...patch };
}

function backup(...runs: RoutineRun[]): RoutineEntry {
    return {
        routine: {
            id: 'backup',
            kind: 'command',
            title: 'Nightly backup',
            schedule: { kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7], time: '03:00' },
            outputKey: 'backup',
            command: 'bun run backup'
        },
        projectId: ATLAS,
        projectName: 'Atlas',
        shared: false,
        local: {},
        digest: 'digest-backup',
        approved: true,
        next: null,
        runs
    };
}

const OLD = run('old', 20, { state: 'failed', exitCode: 1 });
const NEW = run('new', 21, { state: 'failed', exitCode: 2 });

function clockSays(label: string): boolean {
    return routinesButton()?.getAttribute('aria-label') === label;
}

async function listNow(...entries: RoutineEntry[]): Promise<void> {
    routines = entries;
    await act(async () => machine.emit('routine.changed', { projectId: ATLAS }));
}

beforeEach(async () => {
    setSystemTime(zonedTime(2026, 10, 22, 9, 0, AMS));
    localStorage.clear();
    routines = [backup(OLD)];
    machine = new FakeMachine();
    machine.answer('routine.list', () => ({ routines, revs: { [ATLAS]: 1 }, timeZone: AMS }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => routinesButton() !== null && Object.keys(useRoutineFailures.getState().seen).length === 1);
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
    setSystemTime();
});

describe('a routine whose last run failed', () => {
    test('is on the clock and under Needs you until a person opens it, and stays seen after a reload', async () => {
        expect(clockSays('Routines')).toBe(true);

        await listNow(backup(NEW, OLD));
        await until(() => clockSays('Routines, 1 failed'));
        expect(routinesButton()!.querySelector('.bg-status-error')).not.toBeNull();

        await openRoutines();
        await until(() => rowsUnder('Needs you').length === 1);
        expect(rowsUnder('Needs you')[0]).toContain('Failed with exit code 2');

        const card = await openRoutineRow('Nightly backup');
        expect(card.textContent).toContain('Failed with exit code 2');
        await clickOn(button('Close', card));
        await until(() => clockSays('Routines'));

        useRoutineFailures.setState({ seen: {} });
        await act(async () => reloadRoutineFailures());
        expect(clockSays('Routines')).toBe(true);
    });

    test('asks nothing while the next run goes on, and is marked again once that failed as well', async () => {
        await listNow(backup(NEW, OLD));
        await until(() => clockSays('Routines, 1 failed'));

        await listNow(backup(run('next', 22, { state: 'running', endedAt: undefined }), NEW, OLD));
        await until(() => clockSays('Routines'));

        await listNow(backup(run('next', 22, { state: 'failed', exitCode: 1 }), NEW, OLD));
        await until(() => clockSays('Routines, 1 failed'));

        await listNow(backup(run('next', 22, { state: 'done' }), NEW, OLD));
        await until(() => clockSays('Routines'));
    });

    test('gives way to what needs a person, and is still named', async () => {
        const asking: RoutineEntry = { ...backup(), routine: { ...backup().routine, id: 'draft', title: 'Draft' }, approved: false, held: 'outside' };
        await listNow(backup(NEW, OLD), asking);
        await until(() => clockSays('Routines, 1 needs you, 1 failed'));

        expect(routinesButton()!.querySelector('.bg-status-needs-you')).not.toBeNull();
        expect(routinesButton()!.querySelector('.bg-status-error')).toBeNull();
    });

    test('stays marked while its card is open, and is seen once a person turns away from it', async () => {
        await listNow(backup(NEW, OLD));
        await openRoutines();
        const card = await openRoutineRow('Nightly backup');
        expect(clockSays('Routines, 1 failed')).toBe(true);
        expect(rowsUnder('Needs you')).toHaveLength(1);

        await clickOn(button('Close', card));
        await until(() => clockSays('Routines'));
        expect(rowsUnder('Needs you')).toEqual([]);
    });

    test('is not seen on a card that stood in a window nobody was at', async () => {
        const focus = spyOn(document, 'hasFocus').mockReturnValue(false);

        try {
            await listNow(backup(NEW, OLD));
            await openRoutines();
            await clickOn(button('Close', await openRoutineRow('Nightly backup')));
            expect(clockSays('Routines, 1 failed')).toBe(true);

            const card = await openRoutineRow('Nightly backup');
            focus.mockReturnValue(true);
            await act(async () => window.dispatchEvent(new Event('focus')));
            await clickOn(button('Close', card));
            await until(() => clockSays('Routines'));
        } finally {
            focus.mockRestore();
        }
    });
});
