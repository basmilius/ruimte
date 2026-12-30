import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { formatClock } from '@adecore/ui/format';
import { REQUEST_SCHEMAS, zonedTime, type ArtifactSummary, type RequestType, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { act } from 'react';
import { closeRoutineForm } from '@/routines/form-state';
import { useEndpoints } from '@/state/endpoints';
import { useHome } from '@/state/home';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { leaveRoutines, showRoutine, useRoutinesStage } from '@/state/routines-stage';
import { useUi } from '@/state/ui';
import { TransportError } from '@/transport-api/transport';
import { dropMachine, showStart } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { button, buttonWithText, installDesktop, removeDesktop, typeInto } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { machineBridge } from '../../testing/machine-bridge';
import { chatView, projectSummary } from '../../testing/project-fixtures';
import { AMS, NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';
import { useHomeOutput } from './output-panel';

const STUDIO = 'both-studio';
const ATTIC = 'both-attic';
const ATLAS = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const BOREALIS = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const NEW_YORK = 'America/New_York';
const HOUR = 60 * 60 * 1000;
const ALL_REQUESTS = Object.keys(REQUEST_SCHEMAS) as RequestType[];

let page: Mounted;
let studio: FakeMachine;
let attic: FakeMachine;
let release: Array<() => void>;
let studioRoutines: RoutineEntry[];
let atticRoutines: RoutineEntry[];

function text(): string {
    return document.body.textContent ?? '';
}

function saved(artifactId: string, title: string, project: typeof ATLAS, createdAt: number): ArtifactSummary {
    return {
        artifactId,
        projectId: project.projectId,
        projectName: project.name,
        title,
        kind: 'report',
        createdAt,
        latest: {
            versionId: `${artifactId}-v1`,
            number: 1,
            createdAt,
            files: [{ name: 'report.md', mime: 'text/markdown', size: 10, sha256: artifactId }],
            bytes: 10,
            provenance: { maker: 'agent', machineId: 'mac' },
            copiedTo: []
        },
        versionCount: 1,
        totalBytes: 10
    };
}

function machineWith(project: typeof ATLAS): FakeMachine {
    const machine = new FakeMachine();
    machine.answer('project.list', () => ({ projects: [project] }));
    machine.answer('project.open', () => ({
        summary: project,
        document: { version: 3 as const, rev: 1, name: project.name, color: project.color, views: [chatView('chat', 'Chat')] },
        local: { activeViewId: 'chat', views: {} }
    }));

    return machine;
}

function addMachine(machine: FakeMachine, id: string, label: string, project: typeof ATLAS): void {
    useEndpoints.getState().add(remoteEndpoint(id, label));
    useProjectList.getState().setProjects(id, [project]);
    const disconnect = connectFakeMachine(machine, id);
    release.push(() => {
        dropMachine(id);
        disconnect();
        useProjectList.getState().forgetProjects(id);
    });
}

function rows(): string[] {
    return ['Old plan', 'Attic report', 'New plan']
        .map((title) => ({ title, at: text().indexOf(title) }))
        .filter(({ at }) => at >= 0)
        .sort((left, right) => left.at - right.at)
        .map(({ title }) => title);
}

function row(title: string): HTMLElement {
    return [...page.host.querySelectorAll<HTMLElement>('button')].find((entry) => entry.textContent?.includes(title))!;
}

function dialog(name: string): HTMLElement | null {
    return [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((entry) => entry.textContent?.includes(name)) ?? null;
}

function choice(label: string): HTMLElement | null {
    return document.querySelector<HTMLElement>(`form [aria-label="${label}"][role="combobox"]`);
}

async function openOutput(): Promise<void> {
    await until(() => button('Output') !== null);
    await clickOn(button('Output'));
    await until(() => rows().length === 3);
}

async function openRoutines(): Promise<void> {
    await until(() => document.querySelector('button[aria-label^="Routines"]') !== null);
    await clickOn(document.querySelector('button[aria-label^="Routines"]'));
    await until(() => dialog('Week 43') !== null);
}

beforeEach(async () => {
    setSystemTime(NOW);
    release = [];
    studioRoutines = [];
    atticRoutines = [];
    installDesktop({ machine: machineBridge('none') });
    useWindow.getState().setBooting(false);
    useHome.setState({ machine: STUDIO, folded: {} });
    studio = machineWith(ATLAS);
    attic = machineWith(BOREALIS);
    studio.answer('artifact.list', () => ({ artifacts: [saved('old', 'Old plan', ATLAS, NOW - 3 * HOUR), saved('new', 'New plan', ATLAS, NOW - HOUR)] }));
    attic.answer('artifact.list', () => ({ artifacts: [saved('report', 'Attic report', BOREALIS, NOW - 2 * HOUR)] }));
    studio.answer('routine.list', () => ({ routines: studioRoutines, revs: { [ATLAS.projectId]: 3 }, timeZone: AMS }));
    attic.answer('routine.list', () => ({ routines: atticRoutines, revs: { [BOREALIS.projectId]: 7 }, timeZone: NEW_YORK }));
    addMachine(studio, STUDIO, 'Studio', ATLAS);
    addMachine(attic, ATTIC, 'Attic', BOREALIS);
    page = mount();
});

afterEach(async () => {
    await act(async () => {
        closeRoutineForm();
        leaveRoutines();
        useUi.getState().setSettings({ open: false, target: null });
    });
    await page.unmount();
    showStart();

    for (const undo of release) {
        undo();
    }

    useHomeOutput.setState({ open: false });
    useRoutinesStage.setState({ open: false, week: 0, routine: null, runId: null });
    useHome.setState({ machine: null, folded: {}, chats: {} });
    removeDesktop();
    setSystemTime();
});

describe('Output of every machine', () => {
    test('stands in one list by date, with the machine of each row', async () => {
        await page.renderApp();
        await openOutput();

        expect(rows()).toEqual(['New plan', 'Attic report', 'Old plan']);
        expect(row('Attic report').textContent).toContain('Attic');
        expect(row('New plan').textContent).toContain('Studio');
    });

    test('names a machine that is away and leaves its rows out, and brings them back with it', async () => {
        await page.renderApp();
        await openOutput();
        const panel = (): string => page.host.querySelector('[data-surface="panel"]')?.textContent ?? '';
        expect(panel()).not.toContain('Not connected');

        await act(async () => attic.blink());
        expect(rows()).toHaveLength(3);

        await act(async () => attic.lose());
        await until(() => panel().includes('Attic: Not connected'));
        expect(panel()).not.toContain('Attic report');
        expect(panel()).toContain('New plan');

        await act(async () => studio.lose());
        await until(() => panel().includes('Studio: Not connected'));
        expect(panel()).not.toContain('Nothing saved yet');

        await act(async () => attic.reopen());
        await until(() => panel().includes('Attic report'));
        expect(panel()).not.toContain('Attic: Not connected');
    });

    test('names a machine that needs an update for it', async () => {
        attic.answersOnly(ALL_REQUESTS.filter((type) => type !== 'artifact.list'));
        await page.renderApp();
        await until(() => button('Output') !== null);
        await clickOn(button('Output'));
        await until(() => text().includes('Attic: Needs an update'));
        expect(rows()).toEqual(['New plan', 'Old plan']);
    });

    test('a row opens its project on the machine that keeps it', async () => {
        await page.renderApp();
        await openOutput();
        await clickOn(row('Attic report'));
        await until(() => useProject.getState().current?.projectId === BOREALIS.projectId);

        expect(useProject.getState().currentEndpointId).toBe(ATTIC);
        expect(studio.requests('project.open')).toHaveLength(0);
    });

    test('storage has a line per machine, which opens that machine', async () => {
        await page.renderApp();
        await openOutput();
        expect(text()).toContain('Studio: 2 shown, 20 B');
        expect(text()).toContain('Attic: 1 shown, 10 B');

        await clickOn(button('Storage of Attic'));
        expect(useUi.getState().settings.target).toBe(`machines.machine.storage.output:${ATTIC}`);
    });

    test('Remove goes to each machine, and what one refuses stays selected with the reason', async () => {
        studio.answer('artifact.removeMany', () => ({ artifacts: 2, removed: 2, freedBytes: 20 }));
        attic.answer('artifact.removeMany', () => {
            throw new TransportError('disk', 'The disk is read-only');
        });
        await page.renderApp();
        await openOutput();
        await clickOn(button('Select'));
        await clickOn(buttonWithText('Select all'));
        await clickOn(buttonWithText('Remove…'));
        await until(() => dialog('Remove 3 items?') !== null);
        expect(dialog('Remove 3 items?')!.textContent).toContain('from Studio, Attic for good');
        await clickOn(buttonWithText('Remove', dialog('Remove 3 items?')!));
        await until(() => dialog('Remove 3 items?') === null);

        expect(studio.requests('artifact.removeMany').map(({ artifactIds }) => artifactIds.toSorted())).toEqual([['new', 'old']]);
        expect(attic.requests('artifact.removeMany')).toEqual([{ artifactIds: ['report'] }]);
        expect(text()).toContain('Attic: The disk is read-only');
        expect(text()).toContain('1 selected');
        expect(row('Attic report').getAttribute('aria-pressed')).toBe('true');
    });
});

describe('Routines of every machine', () => {
    const morning = (runs: RoutineRun[] = []): RoutineEntry => routineEntry('morning', 'Morning summary', { runs });
    const away = (patch: Partial<RoutineEntry> = {}): RoutineEntry =>
        routineEntry('backup', 'Nightly backup', { projectId: BOREALIS.projectId, projectName: BOREALIS.name, ...patch });

    test('the week is drawn on the clock of this device, whatever the clock of a machine says', async () => {
        const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const night = zonedTime(2026, 10, 22, 23, 0, NEW_YORK);
        studioRoutines = [morning([routineRun('fri', 23, { state: 'done' })])];
        atticRoutines = [away({ runs: [routineRun('late', 22, { state: 'done', routineId: 'backup', due: night, at: night, endedAt: night + 180_000 })] })];
        await page.renderApp();
        await openRoutines();
        const cell = (routine: string, day: number): string =>
            document.querySelectorAll(`[data-routine="${routine}"] [role="gridcell"]`)[day]?.textContent ?? '';
        await until(() => document.querySelector('[data-routine="backup"]') !== null);

        expect(cell('morning', 4)).toContain(formatClock(zonedTime(2026, 10, 23, 9, 0, AMS), here));
        expect(cell('backup', 3)).toBe('');
        expect(cell('backup', 4)).toContain(formatClock(night, here));
        expect(document.querySelector('[data-routine="backup"]')!.textContent).toContain('(Attic time)');
    });

    test('a time to come follows the clock of its machine', async () => {
        atticRoutines = [away({ next: null })];
        await page.renderApp();
        await openRoutines();
        await clickOn(button('Next week'));
        await until(() => document.querySelector('[data-routine="backup"] [data-look="next"]') !== null);

        const monday = document.querySelector('[data-routine="backup"] [role="gridcell"]')!;
        expect(monday.textContent).toContain(formatClock(zonedTime(2026, 10, 26, 9, 0, NEW_YORK), Intl.DateTimeFormat().resolvedOptions().timeZone));
    });

    test('the dot counts every machine, and a machine that is away is named', async () => {
        studioRoutines = [morning([routineRun('fri', 23, { state: 'needs-you' })])];
        atticRoutines = [away({ approved: false, held: 'outside' })];
        await page.renderApp();
        await until(() => button('Routines, 2 need you') !== null);
        await openRoutines();
        expect(dialog('Week 43')!.textContent).toContain('Nightly backup');

        await act(async () => attic.lose());
        await until(() => dialog('Week 43')!.textContent!.includes('Attic: Not connected'));
        expect(dialog('Week 43')!.textContent).not.toContain('Nightly backup');
        expect(dialog('Week 43')!.textContent).toContain('Morning summary');
    });

    test('what a person does to a routine goes to its machine', async () => {
        atticRoutines = [away()];
        await page.renderApp();
        await openRoutines();
        await until(() => document.querySelector('[data-routine="backup"]') !== null);
        await clickOn(document.querySelector('[data-routine="backup"] [role="switch"]'));
        await until(() => attic.requests('routine.pause').length === 1);
        expect(studio.requests('routine.pause')).toHaveLength(0);

        await clickOn(
            [...document.querySelectorAll<HTMLElement>('[data-routine="backup"] button')].find((entry) => entry.textContent?.includes('Nightly backup')) ?? null
        );
        await until(() => useRoutinesStage.getState().routine?.endpointId === ATTIC);
        await until(() => dialog('Nightly backup')?.textContent?.includes('Runs on') === true);
        expect(dialog('Nightly backup')!.textContent).toContain('Attic');
    });

    test('two machines with the same project and routine each open their own', async () => {
        studioRoutines = [morning()];
        atticRoutines = [routineEntry('morning', 'Morning in the attic')];
        await page.renderApp();
        await openRoutines();
        await until(() => text().includes('Morning in the attic'));
        await act(async () => showRoutine({ endpointId: ATTIC, projectId: ATLAS.projectId, routineId: 'morning' }));
        await until(() => dialog('Runs on')?.querySelector('h2')?.textContent === 'Morning in the attic');
    });

    test('a new routine asks for a machine and a project, and is saved there', async () => {
        await page.renderApp();
        await openRoutines();
        await clickOn(buttonWithText('New routine'));
        await until(() => choice('Machine') !== null && choice('Project') !== null);
        await clickOn(choice('Machine'));
        const option = (label: string): HTMLElement | null =>
            [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((entry) => entry.textContent?.includes(label)) ?? null;
        await until(() => option('Studio') !== null && option('Attic') !== null);
        const other = choice('Machine')!.textContent!.includes('Attic') ? 'Studio' : 'Attic';
        await clickOn(option(other));
        await until(() => choice('Machine')!.textContent!.includes(other));
        const [machine, project, rev] = other === 'Attic' ? ([attic, BOREALIS, 7] as const) : ([studio, ATLAS, 3] as const);
        await until(() => choice('Project')!.textContent!.includes(project.name));

        const form = document.querySelector<HTMLFormElement>('form[aria-label="New routine"]')!;
        await clickOn(buttonWithText('Command', form));
        await typeInto(form.querySelector<HTMLInputElement>('input[spellcheck="false"]')!, 'make backup');
        await clickOn(buttonWithText('Create routine', form));
        await until(() => machine.requests('routine.save').length === 1);

        expect(machine.requests('routine.save')[0]).toMatchObject({ projectId: project.projectId, baseRev: rev });
        await until(() => useRoutinesStage.getState().routine?.endpointId === (other === 'Attic' ? ATTIC : STUDIO));
    });
});
