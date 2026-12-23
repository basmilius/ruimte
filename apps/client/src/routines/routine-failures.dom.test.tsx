import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { zonedTime, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { act } from 'react';
import { reloadRoutineFailures, useRoutineFailures } from '@/state/routine-failures';
import { showRoutine, useRoutinesStage } from '@/state/routines-stage';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas } from '../../testing/project-fixtures';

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

function clock(): HTMLElement | null {
    return document.querySelector<HTMLElement>('nav[aria-label="Tools"] button[aria-label^="Routines"]');
}

function clockSays(label: string): boolean {
    return clock()?.getAttribute('aria-label') === label;
}

function failedList(): HTMLElement | null {
    return document.querySelector('section[aria-label="Failed"]');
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
    await until(() => clock() !== null && Object.keys(useRoutineFailures.getState().seen).length === 1);
});

afterEach(async () => {
    await act(async () => useRoutinesStage.setState({ open: false, week: 0, filter: 'project', routine: null, runId: null }));
    await page.unmount();
    workspace.close();
    setSystemTime();
});

describe('a routine whose last run failed', () => {
    test('is on the clock, in the list and on its row until a person opens it, and stays seen after a reload', async () => {
        expect(clockSays('Routines')).toBe(true);

        await listNow(backup(NEW, OLD));
        await until(() => clockSays('Routines, 1 failed'));
        expect(clock()!.querySelector('.bg-status-error')).not.toBeNull();

        await clickOn(clock());
        await until(() => failedList() !== null);
        expect(failedList()!.textContent).toContain('Nightly backup');
        expect(failedList()!.textContent).toContain('Failed with exit code 2');
        expect(document.querySelector('[data-routine="backup"] [role="rowheader"]')?.textContent).toContain('Failed Wed');

        await clickOn(failedList()!.querySelector('button'));
        await until(() => clockSays('Routines'));
        expect(useRoutinesStage.getState().runId).toBe('new');

        useRoutineFailures.setState({ seen: {} });
        await act(async () => reloadRoutineFailures());
        expect(clockSays('Routines')).toBe(true);
    });

    test('is no longer marked once a later run succeeded, and still is while the next one runs', async () => {
        await listNow(backup(run('next', 22, { state: 'running', endedAt: undefined }), NEW, OLD));
        await until(() => clockSays('Routines, 1 failed'));

        await listNow(backup(run('next', 22, { state: 'done' }), NEW, OLD));
        await until(() => clockSays('Routines'));
    });

    test('gives way to what needs a person, and is still named', async () => {
        const asking: RoutineEntry = { ...backup(), routine: { ...backup().routine, id: 'draft', title: 'Draft' }, approved: false, held: 'outside' };
        await listNow(backup(NEW, OLD), asking);
        await until(() => clockSays('Routines, 1 needs you, 1 failed'));

        expect(clock()!.querySelector('.bg-status-needs-you')).not.toBeNull();
        expect(clock()!.querySelector('.bg-status-error')).toBeNull();
    });

    test('is not seen by a page left open in a window nobody is at', async () => {
        await act(async () => showRoutine({ projectId: ATLAS, routineId: 'backup' }));
        const focus = spyOn(document, 'hasFocus').mockReturnValue(false);

        try {
            await listNow(backup(NEW, OLD));
            await until(() => clockSays('Routines, 1 failed'));

            focus.mockReturnValue(true);
            await act(async () => window.dispatchEvent(new Event('focus')));
            await until(() => clockSays('Routines'));
        } finally {
            focus.mockRestore();
        }
    });
});
