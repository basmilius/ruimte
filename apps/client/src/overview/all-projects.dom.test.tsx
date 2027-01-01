import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { PROMPT_SAMPLES } from '@adecore/agents-react/testing';
import { projectSidebarViews, type ChatApprovalItem, type ChatInfo, type ProjectView, type RoutineEntry } from '@ruimte/contracts';
import { act } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useRoutineFailures } from '@/state/routine-failures';
import { chatInfoOf } from '../../testing/chat-info';
import { clickOn, mount, until, type Mounted } from '../../testing/dom';
import { dialogTitled } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { routineEntry, routineRun } from '../../testing/routine-fixtures';
import { closeAttentionQueue, openAttentionQueue, setQueueScope } from '../attention/queue';
import { dropMachine } from '../workspace/connections';

const ENDPOINT = 'fake-machine';
const REMOTE = 'overview-remote-machine';
const NOW = Date.UTC(2026, 9, 30, 10);
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();
const HERE_BUSY: ProjectView = { kind: 'chat', id: 'here-busy', name: 'Refactor', node: { provider: 'claude' } };
const THERE_ASKS: ProjectView = { kind: 'chat', id: 'there-asks', name: 'Fix the build', node: { provider: 'codex' } };
const THERE_SHELL: ProjectView = { kind: 'terminal', id: 'there-shell', name: 'Deploy', node: {} };
const WRITE: ChatApprovalItem = {
    ...(PROMPT_SAMPLES.find((sample) => sample.label === 'Permission · Command')!.items[0] as ChatApprovalItem),
    id: 'write',
    requestId: 'write',
    createdAt: NOW - 6 * 60_000
};

let machine: FakeMachine;
let remote: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;
let disconnect: () => void;
let infos: ChatInfo[];
let remoteInfos: ChatInfo[];
let remoteViews: ProjectView[];
let routines: RoutineEntry[];

function dialog(): HTMLElement {
    return dialogTitled('Attention queue')!;
}

function rows(): string[] {
    return [...dialog().querySelectorAll<HTMLElement>('[aria-pressed]')].map((row) => row.textContent ?? '');
}

function groups(): string[] {
    return [...dialog().querySelectorAll('section > p')].map((heading) => heading.textContent ?? '');
}

function button(text: string): HTMLElement | null {
    return [...dialog().querySelectorAll<HTMLElement>('button')].find((element) => element.textContent?.trim() === text) ?? null;
}

function waiting(chatId: string): ChatInfo {
    return chatInfoOf(chatId, {
        status: 'needs-you',
        requests: [
            {
                itemId: WRITE.id,
                requestId: WRITE.requestId,
                kind: 'approval',
                createdAt: WRITE.createdAt,
                approval: { toolName: 'Bash', subject: 'bun test', description: null, command: 'bun test', canAllowAlways: false }
            }
        ]
    });
}

/* The machine already told the window that its chat works, so only a status takes that back. */
function restHere(): void {
    infos = [chatInfoOf(HERE_BUSY.id)];
    machine.emit('chat.status', { chatId: HERE_BUSY.id, info: infos[0]! });
}

async function openAll(): Promise<void> {
    page = mount();
    await page.renderApp();
    await act(async () => openAttentionQueue());
    await until(() => dialogTitled('Attention queue') !== null);
    await clickOn([...dialog().querySelectorAll<HTMLElement>('[role="radio"]')].find((option) => option.textContent === 'All projects')!);
}

beforeEach(async () => {
    setSystemTime(NOW);
    infos = [chatInfoOf(HERE_BUSY.id, { status: 'running', activeTurnId: 'turn' })];
    remoteInfos = [waiting(THERE_ASKS.id)];
    remoteViews = [THERE_ASKS, THERE_SHELL];
    routines = [];
    machine = new FakeMachine();
    machine.answer('chat.list', () => ({ chats: infos }));
    machine.answer('project.sidebar', () => ({ projects: [{ summary: HERE, views: projectSidebarViews([MAIN, HERE_BUSY], []) }] }));
    remote = new FakeMachine();
    remote.answer('chat.list', () => ({ chats: remoteInfos }));
    remote.answer('chat.attach', ({ chatId }) => ({ info: remoteInfos.find((info) => info.chatId === chatId) ?? waiting(chatId), items: [WRITE] }));
    remote.answer('chat.approve', ({ chatId }) => {
        remoteInfos = remoteInfos.map((info) => (info.chatId === chatId ? chatInfoOf(chatId) : info));
        remote.emit('chat.status', { chatId, info: chatInfoOf(chatId) });
        return {};
    });
    remote.answer('project.sidebar', () => ({ projects: [{ summary: THERE, views: projectSidebarViews(remoteViews, []) }] }));
    remote.answer('project.list', () => ({ projects: [THERE] }));
    remote.answer('project.open', () => ({
        summary: THERE,
        document: { version: 3 as const, rev: 1, name: THERE.name, color: THERE.color, views: remoteViews },
        local: { activeViewId: THERE_ASKS.id, views: {} }
    }));
    remote.answer('routine.list', () => ({ routines, revs: {}, timeZone: 'Europe/Amsterdam' }));
    useEndpoints.getState().add(remoteEndpoint(REMOTE, 'Studio'));
    disconnect = connectFakeMachine(remote, REMOTE);
    workspace = await openFakeWorkspace(machine, { views: [MAIN, HERE_BUSY] }, { activeViewId: MAIN.id, views: {} });
    useProjectList.getState().setProjects(ENDPOINT, [HERE]);
    useProjectList.getState().setProjects(REMOTE, [THERE]);
    useRoutineFailures.setState({ seen: { [REMOTE]: {} } });
});

afterEach(async () => {
    await act(async () => {
        closeAttentionQueue();
        setQueueScope('project');
    });
    await page.unmount();
    workspace.close();
    dropMachine(REMOTE);
    disconnect();
    useEndpoints.getState().remove(REMOTE);
    useProjectList.getState().forgetProjects(REMOTE);
    useRoutineFailures.setState({ seen: {} });
    setSystemTime();
});

describe('the attention queue over all projects', () => {
    test('groups the agents of every machine, names where each stands and answers one without opening its project', async () => {
        await openAll();
        await until(() => rows().length === 2);

        expect(groups()).toEqual(['Needs you1', 'Working1']);
        expect(rows()[0]).toContain('Fix the build');
        expect(rows()[0]).toContain('Borealis · Studio');
        expect(rows()[1]).toContain('Atlas · Fake machine');
        expect(dialog().textContent).toContain('All open projects, 1 left');

        await until(() => button('Allow') !== null);
        await clickOn(button('Allow'));
        await until(() => rows().length === 1);
        expect(remote.requests('chat.approve')[0]).toMatchObject({ chatId: THERE_ASKS.id, requestId: WRITE.requestId, decision: 'allow' });
        expect(machine.requests('chat.approve')).toEqual([]);
        expect(remote.requests('project.open')).toEqual([]);
        expect(useProject.getState().current?.projectId).toBe(HERE.projectId);
    });

    test('a terminal of another project that waits opens that project and shows it', async () => {
        remoteInfos = [];
        await openAll();
        await act(async () =>
            remote.emit('session.status', {
                sessionId: THERE_SHELL.id,
                agent: { kind: 'codex', status: 'needs-you', live: true, agentSessionId: 'cli', transcriptPath: null, updatedAt: NOW - 60_000 }
            })
        );
        await until(() => button('Open session') !== null);
        await clickOn(button('Open session'));
        await until(() => useProject.getState().current?.projectId === THERE.projectId);
        await until(() => page.host.querySelector(`[data-split-cell][data-view-id="${THERE_SHELL.id}"]`) !== null);
        expect(dialogTitled('Attention queue')).toBeNull();
    });

    test('routine runs stand among the agents, by what a person still has to do with them', async () => {
        remoteInfos = [];
        const resumes = NOW + 3_600_000;
        const run = (id: string, title: string, patch: Parameters<typeof routineRun>[2]): RoutineEntry =>
            routineEntry(id, title, { projectId: THERE.projectId, runs: [routineRun(`run-${id}`, 25, patch)] });
        routines = [
            run('asks', 'Triage issues', { state: 'needs-you', chatId: 'run-asks' }),
            {
                ...run('breaks', 'Nightly build', { state: 'failed', error: 'Exit code 2' }),
                routine: { ...routineEntry('breaks', 'Nightly build').routine, kind: 'command', command: 'make' } as never
            },
            run('limited', 'Weekly report', { state: 'limit', chatId: 'run-limited', limitUntil: resumes }),
            run('runs', 'Update packages', { state: 'running', chatId: 'run-runs' }),
            run('ready', 'Morning summary', { state: 'done', chatId: 'run-ready' })
        ];
        await openAll();
        await until(() => rows().length === 5);

        expect(groups()).toEqual(['Needs you1', 'Failed1', 'Paused1', 'Working2']);
        expect(
            rows().map((row) => ['Triage issues', 'Nightly build', 'Weekly report', 'Update packages', 'Refactor'].find((title) => row.includes(title)))
        ).toEqual(['Triage issues', 'Nightly build', 'Weekly report', expect.any(String), expect.any(String)]);
        expect(rows()[0]).toContain('Routine');

        await clickOn([...dialog().querySelectorAll<HTMLElement>('[aria-pressed]')][1]!);
        await until(() => dialog().textContent?.includes('Exit code 2') === true);
        expect(button('Open in Routines')).not.toBeNull();

        await clickOn([...dialog().querySelectorAll<HTMLElement>('[aria-pressed]')][0]!);
        await until(() => button('Allow') !== null);
        await clickOn(button('Allow'));
        await until(() => remote.requests('chat.approve').length === 1);
        expect(remote.requests('chat.approve')[0]).toMatchObject({ chatId: 'run-asks' });
    });

    test('a machine that is not connected is named, and nothing claims to be done', async () => {
        restHere();
        await openAll();
        await until(() => rows().length === 1);
        await act(async () => remote.drop());
        await until(() => rows().length === 0);

        expect(dialog().textContent).toContain('Studio: Not connected');
        expect(dialog().textContent).not.toContain('Nothing is waiting');
    });

    test('a machine that has not answered yet is named as loading', async () => {
        restHere();
        remote.answer('project.sidebar', () => new Promise(() => undefined));
        await openAll();
        await until(() => dialog().textContent?.includes('Studio: Loading…') === true);
        expect(dialog().textContent).not.toContain('Nothing is waiting');
    });

    test('says that nothing waits once every machine answered', async () => {
        restHere();
        remoteInfos = [];
        await openAll();
        await until(() => dialog().textContent?.includes('Nothing is waiting for you.') === true);
        expect(dialog().textContent).toContain('All open projects');
    });

    test('a long group shows its first rows and the rest when asked', async () => {
        const ids = Array.from({ length: 11 }, (_, at) => `there-${at}`);
        remoteViews = ids.map((id) => ({ kind: 'chat', id, name: `Agent ${id}`, node: {} }));
        remoteInfos = ids.map((id) => chatInfoOf(id, { status: 'running', activeTurnId: 'turn' }));
        await openAll();
        await until(() => groups()[0] === 'Working12');
        expect(rows()).toHaveLength(8);
        await clickOn(button('Show 4 more'));
        expect(rows()).toHaveLength(12);
    });
});
