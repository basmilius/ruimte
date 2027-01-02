import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { useDrafts } from '@adecore/agents-react/chat';
import { projectSidebarViews, type ChatInfo, type ProjectView, type RoutineEntry } from '@ruimte/contracts';
import { act } from 'react';
import { useDocument } from '@/state/document';
import { useProcessWarnings } from '@/state/processes';
import { useProjectList } from '@/state/project-list';
import { useRoutinesPanel } from '@/state/routines-panel';
import { useSettings } from '@/state/settings';
import { useTasks } from '@/state/tasks';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { canvasOf, emptyCanvas, projectSummary, terminalNode } from '../../testing/project-fixtures';
import { routineEntry, routineRun } from '../../testing/routine-fixtures';
import { taskOf } from '../../testing/task';

const ENDPOINT = 'fake-machine';
const NOW = Date.UTC(2026, 9, 30, 10);
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();

function chat(id: string, name: string): ProjectView {
    return { kind: 'chat', id, name, node: { provider: 'claude' } };
}

/* The same three chats and a shell in both projects, under ids of their own. */
function agentsOf(prefix: string): ProjectView[] {
    return [chat(`${prefix}-busy`, 'Refactor'), chat(`${prefix}-idle`, 'Notes'), { kind: 'terminal', id: `${prefix}-shell`, name: 'Shell', node: {} }];
}

const VIEWS_HERE = [MAIN, ...agentsOf('here')];
const VIEWS_THERE = agentsOf('there');

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let routines: RoutineEntry[];
let previousSettings: Partial<ReturnType<typeof useSettings.getState>>;

function row(id: string): HTMLElement | null {
    return page.host.querySelector<HTMLElement>(`[data-sidebar-row$="${id}"]`);
}

/* What a screen reader says about a row once the keyboard is on it, after its name. */
function description(id: string): string {
    return document.getElementById(row(id)!.getAttribute('aria-describedby') ?? '')?.textContent ?? '';
}

/* The marks at the right edge of a row, by what a screen reader hears or by the icon. */
function marks(id: string): string[] {
    return [...row(id)!.querySelectorAll<HTMLElement>('[role="img"], [role="status"], .lucide, .rounded-full')]
        .map((mark) => mark.getAttribute('aria-label') ?? mark.getAttribute('class') ?? '')
        .filter((mark) => mark !== '');
}

beforeEach(async () => {
    setSystemTime(NOW);
    const { sidebarScope, needsYouAllProjects } = useSettings.getState();
    previousSettings = { sidebarScope, needsYouAllProjects };
    routines = [];
    const infos: ChatInfo[] = ['here', 'there'].flatMap((prefix) => [
        chatInfoOf(`${prefix}-busy`, { status: 'running', activeTurnId: 'turn' }),
        chatInfoOf(`${prefix}-idle`)
    ]);
    machine = new FakeMachine();
    machine.answer('chat.list', () => ({ chats: infos }));
    machine.answer('session.list', () => ({
        sessions: ['here', 'there'].map((prefix) => ({
            sessionId: `${prefix}-shell`,
            cwd: '/work',
            pid: 1,
            cols: 80,
            rows: 24,
            createdAt: 1,
            attached: 0,
            exited: false,
            agent: null
        }))
    }));
    machine.answer('project.sidebar', () => ({
        projects: [
            { summary: HERE, views: projectSidebarViews(VIEWS_HERE, []) },
            { summary: THERE, views: projectSidebarViews(VIEWS_THERE, []) }
        ]
    }));
    machine.answer('routine.list', () => ({ routines, revs: {}, timeZone: 'Europe/Amsterdam' }));
    workspace = await openFakeWorkspace(machine, { views: VIEWS_HERE }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.list', () => ({ projects: [HERE, THERE] }));
    useProjectList.getState().setProjects(ENDPOINT, [HERE, THERE]);
    useSettings.setState({ sidebarScope: 'all-open', needsYouAllProjects: true });
    page = mount();
    await page.renderApp();
    await act(async () => {
        for (const info of infos) {
            machine.emit('chat.status', { chatId: info.chatId, info });
        }
    });
    await until(() => row('there-busy') !== null);
});

afterEach(async () => {
    await act(async () => {
        useProcessWarnings.getState().forget(ENDPOINT);
        useTasks.setState({ byEndpoint: {} });
        useDrafts.setState({ ids: [] });
    });
    await page.unmount();
    workspace.close();
    useSettings.setState(previousSettings);
    setSystemTime();
});

describe('the row of an agent', () => {
    test('says the same in the project on screen and in another one', async () => {
        await act(async () => {
            useProcessWarnings.getState().setAlerts(
                ENDPOINT,
                ['here', 'there'].map((prefix) => ({
                    id: prefix,
                    kind: 'silent' as const,
                    nodeId: `${prefix}-busy`,
                    pid: null,
                    startTime: null,
                    name: null,
                    since: NOW - 60_000,
                    value: null
                })),
                []
            );
            useDrafts.setState({ ids: ['here-idle', 'there-idle'] });
            for (const prefix of ['here', 'there']) {
                useTasks.getState().putTask(ENDPOINT, taskOf(`task-${prefix}`, { parentId: 'lead', childId: `${prefix}-idle`, title: 'Write the notes' }));
            }
        });

        for (const name of ['busy', 'idle', 'shell']) {
            expect(marks(`there-${name}`)).toEqual(marks(`here-${name}`));
        }

        expect(marks('there-busy')).toContain('Process warning');
        expect(description('there-busy')).toBe('Working, but silent for a while. Open Processes to stop a process.');
        expect(description('here-busy')).toBe(description('there-busy'));
        expect(row('there-idle')!.hasAttribute('aria-describedby')).toBe(false);
        expect(row('there-busy')!.querySelector('[aria-label="Running"]')).not.toBeNull();
        expect(marks('there-idle').length).toBeGreaterThan(1);
        // A shell at its prompt has no agent at work.
        expect(marks('there-shell').some((mark) => mark.includes('rounded-full'))).toBe(false);
    });

    test('a folded canvas says which agent a warning is about and what is wrong', async () => {
        const warning = { pid: 4312, startTime: 1, since: NOW - 12 * 60_000 };
        await act(async () => {
            useDocument.setState((state) => ({ views: [...state.views, canvasOf('canvas-tests', [terminalNode('Tests')])] }));
            useProcessWarnings.getState().setAlerts(
                ENDPOINT,
                [
                    { ...warning, id: 'busy', kind: 'busy-after-turn', nodeId: 'Tests', name: 'vitest', value: 98 },
                    { ...warning, id: 'elsewhere', kind: 'orphan', nodeId: 'here-shell', name: 'node', value: null }
                ],
                []
            );
        });

        expect(description('canvas-tests')).toBe('Tests: vitest still uses 98% of a core after its turn, PID 4312. Open Processes to stop a process.');
        expect(description('here-shell')).toBe('node is still running after its terminal closed, PID 4312. Open Processes to stop a process.');
    });

    test('tells identical workers apart by their PID and counts what it leaves out', async () => {
        await act(async () => {
            useProcessWarnings.getState().setAlerts(
                ENDPOINT,
                [1, 2, 3, 4, 5, 6].map((worker) => ({
                    id: `worker-${worker}`,
                    kind: 'busy-after-turn' as const,
                    nodeId: 'here-shell',
                    pid: 4310 + worker,
                    startTime: 1,
                    since: NOW - 60_000,
                    name: 'vitest',
                    value: 98
                })),
                []
            );
        });

        const said = description('here-shell');
        expect(said.match(/PID \d+/g)).toEqual(['PID 4311', 'PID 4312', 'PID 4313', 'PID 4314']);
        expect(said).toEndWith('And 2 more. Open Processes to stop a process.');
        expect(marks('here-shell')).toContain('6 process warnings');
    });

    test('shortens the title of a node in its warning', async () => {
        const title = 'Run every suite of the client and the server again '.repeat(4).trim();
        await act(async () => {
            useDocument.setState((state) => ({ views: [...state.views, canvasOf('canvas-long', [{ ...terminalNode('long'), title }])] }));
            useProcessWarnings
                .getState()
                .setAlerts(ENDPOINT, [{ id: 'long', kind: 'orphan', nodeId: 'long', pid: 4312, startTime: 1, since: NOW, name: 'node', value: null }], []);
        });
        const mark = row('canvas-long')!.querySelector<HTMLElement>('.lucide-triangle-alert')!.parentElement!;
        await act(async () => {
            mark.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
            mark.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }));
            mark.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
            mark.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        });
        await until(() => document.querySelector('[role="tooltip"]') !== null);

        const shown = document.querySelector('[role="tooltip"]')!.textContent!;
        expect(shown).toStartWith('Run every suite of the client and the se…');
        expect(shown).not.toContain(title);
        expect(description('canvas-long')).toStartWith('Run every suite of the client and the se…: node is still running');
    });

    test('a routine run that waits on a person stands under Needs you and opens in Routines', async () => {
        routines = [
            routineEntry('morning', 'Morning summary', {
                projectId: THERE.projectId,
                runs: [routineRun('run-1', 25, { state: 'needs-you', chatId: 'run-chat', endedAt: undefined })]
            }),
            routineEntry('nightly', 'Nightly build', { projectId: 'project-closed', runs: [routineRun('run-2', 25, { state: 'needs-you', chatId: 'closed' })] })
        ];
        await act(async () => machine.emit('routine.changed', { projectId: THERE.projectId }));
        await until(() => row('needs:run-chat') !== null);

        expect(row('needs:run-chat')!.textContent).toContain('Morning summary');
        // A clock in front says what it is, and a screen reader hears it after the name.
        expect(row('needs:run-chat')!.querySelector('.lucide-clock')).not.toBeNull();
        expect(row('needs:run-chat')!.querySelector('.sr-only')?.textContent).toBe(' Routine');
        expect(row('needs:closed')).toBeNull();
        expect(page.host.querySelector('[data-sidebar-row^="project:"][aria-label^="Borealis"] [aria-label="1 waiting"]')).not.toBeNull();

        machine.answer('project.open', () => ({
            summary: THERE,
            document: { version: 3 as const, rev: 1, name: THERE.name, color: THERE.color, views: VIEWS_THERE },
            local: { activeViewId: 'there-busy', views: {} }
        }));
        await clickOn(row('needs:run-chat'));
        await until(() => useRoutinesPanel.getState().card !== null);
        expect(useRoutinesPanel.getState().card).toMatchObject({ projectId: THERE.projectId, routineId: 'morning', moment: { runId: 'run-1' } });
    });
});
