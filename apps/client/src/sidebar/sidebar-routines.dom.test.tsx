import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { projectSidebarViews, type ProjectView, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import { act } from 'react';
import { useSidebarProjects } from '@/project/sidebar-projects';
import { useProjectList } from '@/state/project-list';
import { useRoutinesStage } from '@/state/routines-stage';
import { useSettings } from '@/state/settings';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, pressKey, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { projectSummary } from '../../testing/project-fixtures';
import { NOW, routineEntry, routineRun } from '../../testing/routine-fixtures';

const ENDPOINT = 'fake-machine';
const MINUTE = 60_000;
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const VIEWS_HERE: ProjectView[] = [{ kind: 'file', id: 'here-notes', name: 'Notes', path: 'notes.txt' }];
const VIEWS_THERE: ProjectView[] = [{ kind: 'file', id: 'there-notes', name: 'Notes', path: 'notes.txt' }];
const NO_LIST_STATE = { order: [], collapsed: [], separators: [], renamingSeparatorId: null, newViewFor: null };

const { sidebarScope, needsYouAllProjects } = useSettings.getState();

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let routines: RoutineEntry[];

function rows(): HTMLElement[] {
    return [...page.host.querySelectorAll<HTMLElement>('[data-sidebar-row]')];
}

function row(id: string): HTMLElement | undefined {
    return rows().find((entry) => entry.dataset.sidebarRow!.endsWith(id));
}

function heading(name: string): HTMLElement {
    return rows().find((entry) => entry.dataset.sidebarRow!.startsWith('project:') && entry.getAttribute('aria-label')!.startsWith(name))!;
}

function count(name: string): string | null {
    return heading(name).querySelector('[aria-label$="waiting"]')?.getAttribute('aria-label') ?? null;
}

/* What the rows from the heading of one project to the next one say, in the order they are drawn. */
function listUnder(name: string): string[] {
    const after = rows().slice(rows().indexOf(heading(name)) + 1);
    const end = after.findIndex((entry) => entry.dataset.sidebarRow!.startsWith('project:'));

    return (end === -1 ? after : after.slice(0, end)).map((entry) => entry.querySelector('.truncate')!.textContent!);
}

function runOf(id: string, projectId: string, title: string, patch: Partial<RoutineRun> & Pick<RoutineRun, 'state'>): RoutineEntry {
    return routineEntry(id, title, { projectId, runs: [routineRun(`run-${id}`, 25, { chatId: `chat-${id}`, endedAt: undefined, ...patch })] });
}

/* A run that waits on a person, as the machine tells it: the run by its routine, and its chat with the question. */
async function waits(id: string, projectId: string, title: string, minutes: number): Promise<void> {
    routines = [...routines, runOf(id, projectId, title, { state: 'needs-you' })];

    await act(async () => {
        machine.emit('chat.status', {
            chatId: `chat-${id}`,
            info: chatInfoOf(`chat-${id}`, {
                status: 'needs-you',
                requests: [{ requestId: `request-${id}`, itemId: `item-${id}`, kind: 'approval', createdAt: NOW - minutes * MINUTE }]
            })
        });
        machine.emit('routine.changed', { projectId });
    });

    await until(() => row(`needs:chat-${id}`) !== undefined);
}

async function answered(id: string, projectId: string): Promise<void> {
    routines = routines.map((entry) =>
        entry.routine.id === id ? { ...entry, runs: entry.runs.map((run) => ({ ...run, state: 'running' as const })) } : entry
    );

    await act(async () => {
        machine.emit('chat.status', { chatId: `chat-${id}`, info: chatInfoOf(`chat-${id}`, { status: 'running', activeTurnId: 'turn' }) });
        machine.emit('routine.changed', { projectId });
    });

    await until(() => row(`needs:chat-${id}`) === undefined);
}

async function open(views: ProjectView[], settings: Partial<ReturnType<typeof useSettings.getState>>): Promise<void> {
    workspace = await openFakeWorkspace(machine, { views }, { activeViewId: null, views: {} });
    machine.answer('project.list', () => ({ projects: [HERE, THERE] }));
    machine.answer('project.sidebar', () => ({
        projects: [
            { summary: HERE, views: projectSidebarViews(views, []) },
            { summary: THERE, views: projectSidebarViews(VIEWS_THERE, []) }
        ]
    }));
    machine.answer('routine.list', () => ({ routines, revs: {}, timeZone: 'Europe/Amsterdam' }));
    useProjectList.getState().setProjects(ENDPOINT, [HERE, THERE]);
    useSettings.setState(settings);
    page = mount();
    await page.renderApp();
}

beforeEach(() => {
    setSystemTime(NOW);
    useSidebarProjects.setState(NO_LIST_STATE);
    routines = [];
    machine = new FakeMachine();
});

afterEach(async () => {
    await act(async () => useRoutinesStage.setState({ open: false, routine: null, runId: null }));
    await page.unmount();
    workspace.close();
    useSettings.setState({ sidebarScope, needsYouAllProjects });
    useSidebarProjects.setState(NO_LIST_STATE);
    setSystemTime();
});

describe('a routine that waits, under its project', () => {
    beforeEach(async () => {
        await open(VIEWS_HERE, { sidebarScope: 'all-open' });
        await until(() => row('view:there-notes') !== undefined);
    });

    test('has a row over the views for every run the count holds, the one that waits longest first', async () => {
        routines = [
            runOf('busy', THERE.projectId, 'Busy', { state: 'running' }),
            runOf('limit', THERE.projectId, 'On a limit', { state: 'limit' }),
            runOf('failed', THERE.projectId, 'Failed', { state: 'failed', endedAt: NOW })
        ];
        await waits('links', THERE.projectId, 'Link check', 3);
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);
        await waits('morning', HERE.projectId, 'Morning summary', 1);

        expect(listUnder('Borealis')).toEqual(['Weekly dependency check', 'Link check', 'Notes', 'New view']);
        expect(count('Borealis')).toBe('2 waiting');
        expect(listUnder('Atlas')).toEqual(['Morning summary', 'Notes', 'New view']);
        expect(count('Atlas')).toBe('1 waiting');
        expect(row('needs:chat-weekly')).toBeDefined();

        const weekly = row('run:run-weekly')!;
        expect(weekly.querySelector('.lucide-clock')).not.toBeNull();
        expect(weekly.querySelector('time')!.textContent).toBe('12m');
        // The tag takes the room of the name, so only a screen reader hears it.
        expect([...weekly.querySelectorAll('.sr-only')].map((text) => text.textContent)).toContain(' Routine');
        expect(weekly.querySelector('.lucide-clock')!.closest('[data-view-index]')).toBeNull();
    });

    test('stays while the project is folded, whose views stay away', async () => {
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);
        await clickOn(heading('Borealis'));

        expect(heading('Borealis').getAttribute('aria-expanded')).toBe('false');
        expect(listUnder('Borealis')).toEqual(['Weekly dependency check']);

        await act(async () => heading('Borealis').focus());
        await pressKey(heading('Borealis'), 'ArrowDown');
        expect(document.activeElement).toBe(row('run:run-weekly')!);
    });

    test('opens its run in Routines, also from a project that is not on screen', async () => {
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);
        machine.answer('project.open', () => ({
            summary: THERE,
            document: { version: 3 as const, rev: 1, name: THERE.name, color: THERE.color, views: VIEWS_THERE },
            local: { activeViewId: null, views: {} }
        }));
        await clickOn(row('run:run-weekly')!);
        await until(() => useRoutinesStage.getState().open);

        expect(useRoutinesStage.getState()).toMatchObject({ routine: { projectId: THERE.projectId, routineId: 'weekly' }, runId: 'run-weekly' });
    });

    test('goes with the count once it is answered, and hands the keyboard to the row under it', async () => {
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);
        await act(async () => row('run:run-weekly')!.focus());
        await answered('weekly', THERE.projectId);

        expect(listUnder('Borealis')).toEqual(['Notes', 'New view']);
        expect(count('Borealis')).toBeNull();
        await until(() => document.activeElement === row('view:there-notes'));
    });

    test('goes with the count while it is snoozed', async () => {
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);
        await act(async () => machine.emit('snooze.changed', { snoozes: [{ projectId: THERE.projectId, nodeId: 'chat-weekly', until: NOW + 10 * MINUTE }] }));
        await until(() => row('run:run-weekly') === undefined);

        expect(count('Borealis')).toBeNull();
    });
});

describe('a routine that waits, under Needs you', () => {
    test('stands there with only the project on screen in the sidebar, and has no second row', async () => {
        await open(VIEWS_HERE, { sidebarScope: 'current', needsYouAllProjects: false });
        routines = [runOf('elsewhere', THERE.projectId, 'Link check', { state: 'needs-you' })];
        await waits('morning', HERE.projectId, 'Morning summary', 1);

        expect(row('needs:chat-morning')!.textContent).toContain('Morning summary');
        expect(row('run:run-morning')).toBeUndefined();
        expect(row('needs:chat-elsewhere')).toBeUndefined();
    });

    test('stands there from every open project once a person turned that on', async () => {
        await open(VIEWS_HERE, { sidebarScope: 'current', needsYouAllProjects: true });
        await waits('morning', HERE.projectId, 'Morning summary', 1);
        await waits('weekly', THERE.projectId, 'Weekly dependency check', 12);

        expect(row('needs:chat-morning')!.textContent).toContain('Morning summary');
        expect(row('needs:chat-weekly')!.textContent).toContain('Weekly dependency check');
    });

    test.each([false, true])('stands there in a project without views, across projects: %p', async (everywhere) => {
        await open([], { sidebarScope: 'current', needsYouAllProjects: everywhere });
        await until(() => page.host.textContent!.includes('No views yet.'));
        await waits('morning', HERE.projectId, 'Morning summary', 1);

        expect(row('needs:chat-morning')!.tabIndex).toBe(0);
        expect(page.host.textContent).toContain('No views yet.');
    });
});
