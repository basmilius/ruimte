import { afterEach, beforeEach, describe, expect, setSystemTime, test } from 'bun:test';
import { projectSidebarViews, type AgentInfo, type ChatInfo, type ProjectSummary, type ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { projectSwitch } from '@/project/open';
import { startWindowTabs, useWindowTabs } from '@/project/window-tabs';
import { useDesignChat } from '@/state/design-chat';
import { useDocument } from '@/state/document';
import { useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSessions } from '@/state/sessions';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { startWaitingSinceWatch, useWaitingSince } from '@/state/waiting';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import { startHandedView } from '@/view-windows/handed-view';
import { dropMachine } from '@/workspace/connections';
import { chatInfoOf } from '../../testing/chat-info';
import { mount, pressNextNeedsYou, until, type Mounted } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { remoteEndpoint } from '../../testing/fake-link';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { sidebarMachineSnapshot } from '../project/sidebar-projects';
import { menuContext } from '../shell/menu/context';
import { nextWaitingTitle } from './next-waiting';

const ENDPOINT = 'fake-machine';
const REMOTE = 'wait-remote-machine';
const NOW = Date.UTC(2026, 9, 30, 10);
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('wait-borealis', 'Borealis', '/work/borealis');
const HERE_KEY = endpointKey(ENDPOINT, HERE.projectId);
const THERE_KEY = endpointKey(ENDPOINT, THERE.projectId);
const MAIN = emptyCanvas();
const OTHER = emptyCanvas('other-main', 'Other canvas');
const previousNavigation = useSettings.getState().projectNavigation;
const previousScope = useSettings.getState().sidebarScope;

let machine: FakeMachine;
let newer: ProjectView;
let older: ProjectView;
let workspace: FakeWorkspace;
let page: Mounted;
let stopTabs: () => void;
let infos: Record<string, ChatInfo>;
let run = 0;
let disconnectRemote: (() => void) | null;
let stopWaiting: () => void;
let stopHanded: (() => void) | null;
let showView: ((view: string, project?: string) => void) | null;

function response(summary: ProjectSummary, views: ProjectView[]) {
    return {
        summary,
        document: { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views },
        local: { activeViewId: views[0]!.id, views: {} }
    };
}

function opened(projectId: string) {
    return projectId === HERE.projectId ? response(HERE, [MAIN, newer]) : response(THERE, [OTHER, older]);
}

function waiting(chatId: string, createdAt: number): ChatInfo {
    return chatInfoOf(chatId, {
        status: 'needs-you',
        requests: [{ requestId: `request-${chatId}`, itemId: `item-${chatId}`, kind: 'approval', createdAt }]
    });
}

function waitingAgent(updatedAt: number): AgentInfo {
    return { kind: 'claude', status: 'needs-you', live: true, agentSessionId: 'cli', transcriptPath: null, updatedAt };
}

function terminalSession(sessionId: string, createdAt: number, agent: AgentInfo) {
    return { sessionId, cwd: '/work/borealis', pid: 1, cols: 80, rows: 24, createdAt, attached: 0, exited: false, agent };
}

/*
 * A shell where another window has Borealis as its tab, which this one asks for as well and is refused. `become` makes
 * this page that other window, which hears what it was handed first.
 */
async function giveToOtherWindow(): Promise<{ handed: (string | undefined)[][]; become(): Promise<void> }> {
    const handed: (string | undefined)[][] = [];
    let owned = HERE_KEY;
    stopTabs();
    installDesktop({
        holdTabs: async (keys) => keys.filter((key) => key === owned),
        claimWindow: async (key) => key === null || key === owned,
        openWindow: (key, view) => void handed.push([key ?? undefined, view]),
        onShowView: (listener) => {
            showView = listener;

            return () => undefined;
        }
    });
    await act(async () => {
        stopTabs = startWindowTabs();
    });

    return {
        handed,
        become: async () => {
            owned = THERE_KEY;
            await act(async () => {
                stopHanded = startHandedView();
                showView!(handed[0]![1]!, THERE_KEY);
            });
        }
    };
}

function showing(projectId: string, nodeId: string): boolean {
    return useProject.getState().current?.projectId === projectId && usePromptFront.getState().request?.nodeId === nodeId;
}

beforeEach(async () => {
    disconnectRemote = null;
    stopHanded = null;
    showView = null;
    localStorage.clear();
    setSystemTime(NOW);
    stopWaiting = startWaitingSinceWatch();
    const since = NOW - 60 * 60_000 + ++run * 60_000;
    newer = { kind: 'chat', id: `tab-newer-${run}`, name: 'Current review', node: {} };
    older = { kind: 'chat', id: `tab-older-${run}`, name: 'Background review', node: {} };
    infos = { [newer.id]: waiting(newer.id, since + 20_000), [older.id]: waiting(older.id, since) };
    machine = new FakeMachine();
    machine.answer('chat.list', () => ({ chats: Object.values(infos) }));
    machine.answer('chat.attach', ({ chatId }) => ({ info: infos[chatId] ?? chatInfoOf(chatId), items: [] }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN, newer] }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.open', ({ projectId }) => opened(projectId!));
    machine.answer('project.list', () => ({ projects: [HERE, THERE] }));
    machine.answer('project.sidebar', () => ({
        projects: [
            { summary: HERE, views: projectSidebarViews([MAIN, newer], []) },
            { summary: THERE, views: projectSidebarViews([OTHER, older], []) }
        ]
    }));
    useProjectList.getState().setProjects(ENDPOINT, [HERE, THERE]);
    history.replaceState(null, '', `?state=${encodeURIComponent(JSON.stringify([`${ENDPOINT}:${HERE.projectId}`, `${ENDPOINT}:${THERE.projectId}`]))}`);
    useSettings.setState({ projectNavigation: 'tabs', sidebarScope: 'current' });
    stopTabs = startWindowTabs();
    page = mount();
    await page.renderApp();
    await until(() => page.host.querySelector(`[data-tab-key="${ENDPOINT}:${THERE.projectId}"] [aria-label="1 waiting"]`) !== null);
    await act(async () => usePromptFront.setState({ request: null }));
});

afterEach(async () => {
    await page.unmount();
    stopHanded?.();
    useDesignChat.setState({ picked: {}, listing: {} });
    removeDesktop();
    stopTabs();
    workspace.close();
    stopWaiting();
    dropMachine(REMOTE);
    disconnectRemote?.();
    useEndpoints.getState().remove(REMOTE);
    useSettings.setState({ projectNavigation: previousNavigation, sidebarScope: previousScope });
    useSnoozes.getState().receive(ENDPOINT, []);
    history.replaceState(null, '', location.pathname);
    setSystemTime();
});

describe("next wait across this window's project tabs", () => {
    test('visits the older background wait, advances to the current project and wraps', async () => {
        const reads = machine.requests('project.sidebar').length;
        expect(nextWaitingTitle()).toBe('Borealis / Background review');
        await pressNextNeedsYou();
        await until(() => showing(THERE.projectId, older.id));
        await until(() => page.host.querySelector(`[data-split-cell][data-view-id="${older.id}"]`) !== null);
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, newer.id));
        await pressNextNeedsYou();
        await until(() => showing(THERE.projectId, older.id));
        expect(machine.requests('project.sidebar')).toHaveLength(reads);
        expect(machine.requests('chat.send')).toEqual([]);
    });

    test('opens the view of a wait in the other window that has its project, and both windows go on from there', async () => {
        const { handed, become } = await giveToOtherWindow();
        const onCanvas = { ...OTHER, nodes: [{ id: older.id, kind: 'chat' as const, title: 'Background review', x: 0, y: 0, w: 1, h: 1 }] };
        machine.answer('project.open', ({ projectId }) => (projectId === HERE.projectId ? opened(projectId) : response(THERE, [MAIN, onCanvas])));
        await act(async () => machine.emit('project.summary', { summary: THERE, views: projectSidebarViews([MAIN, onCanvas], []) }));
        expect(useWindowTabs.getState().tabs.keys).toEqual([HERE_KEY]);
        await pressNextNeedsYou();
        await until(() => handed.length > 0 && !projectSwitch.busy);

        expect(handed.map(([key]) => key)).toEqual([THERE_KEY]);
        expect(useProject.getState().current?.projectId).toBe(HERE.projectId);
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, newer.id));

        await become();
        await until(() => useProject.getState().current?.projectId === THERE.projectId && useDocument.getState().activeViewId === OTHER.id);
        await pressNextNeedsYou();
        await until(() => handed.length > 1);
        expect(handed[1]![0]).toBe(HERE_KEY);
    });

    test.each(['a design of its own', 'a design on a canvas'])('a waiting chat of %s comes up in the other window over the chat it showed', async (place) => {
        const { handed, become } = await giveToOtherWindow();
        const later = { id: `later-${run}`, name: 'Newest', node: {} };
        const design = { id: `design-${run}`, path: 'landing', chats: [{ id: older.id, name: 'Waiting', node: {} }, later] };
        const view: ProjectView =
            place === 'a design of its own'
                ? { ...design, kind: 'design', name: 'Landing', node: {} }
                : { ...OTHER, nodes: [{ ...design, kind: 'design', title: 'Landing', x: 0, y: 0, w: 480, h: 640 }] };
        machine.answer('project.open', ({ projectId }) => (projectId === HERE.projectId ? opened(projectId) : response(THERE, [MAIN, view])));
        await act(async () => machine.emit('project.summary', { summary: THERE, views: projectSidebarViews([MAIN, view], []) }));
        await pressNextNeedsYou();
        await until(() => handed.length > 0 && !projectSwitch.busy);
        await become();
        await until(() => useProject.getState().current?.projectId === THERE.projectId && useDocument.getState().activeViewId === view.id);

        expect(useDesignChat.getState().picked[design.id]).toBe(older.id);
    });

    test('the Go menu offers a wait that only a background tab holds', async () => {
        await act(async () => useSnoozes.getState().receive(ENDPOINT, [{ nodeId: newer.id, until: NOW + 60_000 }]));
        expect(nextWaitingTitle()).toBe('Borealis / Background review');
        expect(menuContext('station').somethingWaits).toBe(true);
    });

    test('a snoozed background wait is skipped without opening its project', async () => {
        await act(async () => useSnoozes.getState().receive(ENDPOINT, [{ nodeId: older.id, until: NOW + 60_000 }]));
        const opens = machine.requests('project.open').length;
        expect(nextWaitingTitle()).toBe('Current review');
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, newer.id));
        expect(machine.requests('project.open')).toHaveLength(opens);
    });

    test('an offline background snapshot is skipped and reading the next title starts no request', async () => {
        await act(async () => machine.drop());
        await until(() => sidebarMachineSnapshot(ENDPOINT)?.state === 'offline');
        const reads = machine.sent.length;
        expect(nextWaitingTitle()).toBe('Current review');
        expect(machine.sent).toHaveLength(reads);
    });

    test('equal project and chat ids on two machines remain two destinations', async () => {
        const remote = new FakeMachine();
        const remoteProject = { ...HERE, name: 'Remote Atlas', folder: '/remote/atlas' };
        const remoteChat: ProjectView = { ...newer, name: 'Remote approval' };
        const remoteMain = emptyCanvas('remote-main', 'Remote canvas');
        const info = waiting(newer.id, infos[older.id]!.requests![0]!.createdAt - 1_000);
        remote.answer('chat.list', () => ({ chats: [info] }));
        remote.answer('chat.attach', () => ({ info, items: [] }));
        remote.answer('project.open', () => response(remoteProject, [remoteMain, remoteChat]));
        remote.answer('project.list', () => ({ projects: [remoteProject] }));
        remote.answer('project.sidebar', () => ({ projects: [{ summary: remoteProject, views: projectSidebarViews([remoteMain, remoteChat], []) }] }));
        await act(async () => {
            useEndpoints.getState().add(remoteEndpoint(REMOTE, 'Review machine'));
            disconnectRemote = connectFakeMachine(remote, REMOTE);
            useProjectList.getState().setProjects(REMOTE, [remoteProject]);
            useWindowTabs.setState({
                tabs: { keys: [`${ENDPOINT}:${HERE.projectId}`, `${REMOTE}:${HERE.projectId}`], active: `${ENDPOINT}:${HERE.projectId}` }
            });
        });
        await until(() => sidebarMachineSnapshot(REMOTE)?.state === 'ready');
        expect(nextWaitingTitle()).toBe('Remote Atlas / Remote approval');
        await pressNextNeedsYou();
        await until(() => useProject.getState().currentEndpointId === REMOTE && showing(HERE.projectId, newer.id));
        const front = usePromptFront.getState().request!.seq;
        await pressNextNeedsYou();
        await until(() => useProject.getState().currentEndpointId === ENDPOINT && usePromptFront.getState().request?.seq !== front);
        expect(remote.requests('project.open')).toHaveLength(1);
        expect(remote.requests('chat.send')).toEqual([]);
    });

    test('a wait removed while its project opens is not revealed, and repeated presses share the switch', async () => {
        let finish: (() => void) | undefined;
        machine.answer(
            'project.open',
            ({ projectId }) =>
                new Promise((resolve) => {
                    finish = () => resolve(opened(projectId!));
                })
        );
        const opens = machine.requests('project.open').length;
        await pressNextNeedsYou();
        await until(() => finish !== undefined);
        const pendingTitle = nextWaitingTitle();
        await pressNextNeedsYou();
        expect(machine.requests('project.open')).toHaveLength(opens + 1);
        infos[older.id] = chatInfoOf(older.id);
        await act(async () => {
            machine.emit('chat.status', { chatId: older.id, info: infos[older.id]! });
            finish!();
        });
        await until(() => useProject.getState().current?.projectId === THERE.projectId && projectSwitch.state.kind === 'idle');
        expect(usePromptFront.getState().request).toBeNull();
        expect(page.host.querySelector(`[data-split-cell][data-view-id="${older.id}"]`) === null).toBe(true);
        expect(pendingTitle).toBeNull();
    });

    test('a failed project open reveals no prompt and keeps the normal route back', async () => {
        machine.answer('project.open', () => Promise.reject(new Error('The folder disappeared.')));
        await pressNextNeedsYou();
        await until(() => projectSwitch.state.kind === 'failed');
        expect(usePromptFront.getState().request).toBeNull();
        machine.answer('project.open', ({ projectId }) => opened(projectId!));
        await act(async () => projectSwitch.back());
        await until(() => projectSwitch.state.kind === 'idle');
        expect(useProject.getState().current?.projectId).toBe(HERE.projectId);
        const opens = machine.requests('project.open').length;
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, newer.id));
        expect(machine.requests('project.open')).toHaveLength(opens);
    });

    test('a requestless terminal keeps its place between two chat waits after opening its project', async () => {
        const terminal: ProjectView = { kind: 'terminal', id: `bare-terminal-${run}`, name: 'Terminal review', node: {} };
        const middle: ProjectView = { kind: 'chat', id: `middle-chat-${run}`, name: 'Middle review', node: {} };
        const since = infos[older.id]!.requests![0]!.createdAt;
        infos[newer.id] = waiting(newer.id, since);
        infos[middle.id] = waiting(middle.id, since + 20_000);
        infos[older.id] = chatInfoOf(older.id);
        const here = () => response(HERE, [MAIN, newer, middle]);
        const there = () => response(THERE, [OTHER, terminal]);
        machine.answer('project.open', ({ projectId }) => (projectId === HERE.projectId ? here() : there()));
        await act(async () => {
            machine.emit('project.changed', { projectId: HERE.projectId, document: here().document });
            machine.emit('project.summary', { summary: THERE, views: projectSidebarViews([OTHER, terminal], []) });
            machine.emit('chat.status', { chatId: newer.id, info: infos[newer.id]! });
            machine.emit('chat.status', { chatId: middle.id, info: infos[middle.id]! });
            machine.emit('chat.status', { chatId: older.id, info: infos[older.id]! });
            machine.emit('session.status', { sessionId: terminal.id, agent: waitingAgent(since + 10_000) });
            machine.emit('session.status', { sessionId: terminal.id, agent: waitingAgent(since + 30_000) });
        });
        const session = terminalSession(terminal.id, since, waitingAgent(since + 30_000));
        machine.answer('session.list', () => ({ sessions: [session] }));
        machine.answer('session.create', () => session);
        machine.answer('session.attach', () => ({ screen: '', cols: 80, rows: 24, exited: false }));
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, newer.id));
        await pressNextNeedsYou();
        await until(() => showing(THERE.projectId, terminal.id));
        await pressNextNeedsYou();
        await until(() => showing(HERE.projectId, middle.id));
    });

    test('a background-only terminal retains the earlier live sighting through a reconnect', async () => {
        await page.unmount();
        const id = `reconnect-terminal-${run}`;
        const since = infos[older.id]!.requests![0]!.createdAt;
        const terminal: ProjectView = { kind: 'terminal', id, name: 'Reconnect review', node: {} };
        const key = endpointKey(ENDPOINT, id);
        await act(async () => {
            machine.emit('session.status', { sessionId: id, agent: waitingAgent(since) });
            machine.emit('session.status', { sessionId: id, agent: waitingAgent(since + 30_000) });
        });
        machine.answer('session.list', () => ({ sessions: [terminalSession(id, since, waitingAgent(since + 30_000))] }));
        machine.answer('project.sidebar', () => ({ projects: [{ summary: THERE, views: projectSidebarViews([OTHER, terminal], []) }] }));
        page = mount();
        await page.renderApp();
        await until(() => sidebarMachineSnapshot(ENDPOINT)?.state === 'ready');
        await act(async () => useSessions.getState().clear(ENDPOINT));
        expect(useWaitingSince.getState().byKey.get(key)).toBe(since);
        await act(async () => machine.drop());
        expect(useWaitingSince.getState().byKey.get(key)).toBe(since);
        await act(async () => machine.reopen());
        await until(() => sidebarMachineSnapshot(ENDPOINT)?.state === 'ready');
        expect(useWaitingSince.getState().byKey.get(key)).toBe(since);
    });
});
