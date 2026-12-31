import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { projectSidebarViews, type AgentInfo, type ChatInfo, type ProjectView } from '@ruimte/contracts';
import { openProject } from '@/project/open';
import { startWindowTabs, useWindowTabs } from '@/project/window-tabs';
import { startRoutineWatch } from '@/routines/routine-list';
import { useDocument } from '@/state/document';
import { HOME_CHATS_STORAGE_KEY, HOME_MACHINE_STORAGE_KEY, keepHomeChats, useHome } from '@/state/home';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useRoutineLists } from '@/state/routine-lists';
import { useRoutinesStage } from '@/state/routines-stage';
import { useSettings } from '@/state/settings';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { provideViewHomes } from '@/state/view-homes';
import { setAuxWindowId } from '@/state/window-target';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import { startTaskWatch } from '@/tasks/watch';
import { enterWorkspace } from '@/workspace/connections';
import { windowWorkspace } from '@/workspace/window';
import { chatInfoOf } from '../../testing/chat-info';
import { until } from '../../testing/dom';
import { installDesktop, removeDesktop } from '../../testing/dom-helpers';
import { FakeMachine } from '../../testing/fake-machine';
import { fakeNotifications, type RaisedNotification } from '../../testing/fake-notification';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { AMS, routineEntry, routineRun } from '../../testing/routine-fixtures';
import { recordPlayed, soundsSettled } from '../../testing/sounds';
import { taskOf } from '../../testing/task';
import { startAgentNotifications } from './notifications';
import { setSoundPorts } from './sounds';
import { holdWindowProjects } from './window-projects';

const ENDPOINT = 'fake-machine';
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();
const REVIEW: ProjectView = { kind: 'chat', id: 'review', name: 'Review', node: {} };
const BUILD: ProjectView = { kind: 'terminal', id: 'build', name: 'Build', node: {} };
const THERE_LOCK = `ruimte-window-project-${endpointKey(ENDPOINT, THERE.projectId)}`;
const THERE_MAIN_LOCK = `ruimte-main-window-project-${endpointKey(ENDPOINT, THERE.projectId)}`;
const THERE_SHOWN_LOCK = `ruimte-shown-project-${endpointKey(ENDPOINT, THERE.projectId)}`;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let shown: RaisedNotification[];
let played: string[];
let infos: ChatInfo[];
let locks: FakeLocks;
let stops: (() => void)[];

/* The locks of the windows of this app, where a test holds one as another window. */
class FakeLocks {
    readonly held: { name: string; mode: string }[] = [];

    async query(): Promise<{ held: { name: string; mode: string }[] }> {
        return { held: [...this.held] };
    }

    async request(name: string, { mode = 'exclusive' }: LockOptions, run: (lock: { name: string } | null) => unknown): Promise<void> {
        if (this.held.some((lock) => lock.name === name && (lock.mode === 'exclusive' || mode === 'exclusive'))) {
            await run(null);

            return;
        }

        const lock = { name, mode };
        this.held.push(lock);
        await run(lock);
        this.held.splice(this.held.indexOf(lock), 1);
    }
}

function replaceGlobal(target: object, name: string, value: unknown): void {
    const original = Object.getOwnPropertyDescriptor(target, name);
    Object.defineProperty(target, name, { configurable: true, writable: true, value });

    stops.push(() => {
        if (original) {
            Object.defineProperty(target, name, original);
        } else {
            Reflect.deleteProperty(target, name);
        }
    });
}

async function status(patch: Partial<ChatInfo>, chatId = 'review'): Promise<void> {
    const info = chatInfoOf(chatId, patch);
    infos = [info];
    machine.emit('chat.status', { chatId, info });
    await soundsSettled();
}

async function terminal(agent: Partial<AgentInfo> | null): Promise<void> {
    const info: AgentInfo | null =
        agent === null ? null : { kind: 'codex', status: 'idle', live: true, agentSessionId: 'cli', transcriptPath: null, updatedAt: 1, ...agent };
    machine.emit('session.status', { sessionId: 'build', agent: info });
    await soundsSettled();
}

async function waits(createdAt = 1, chatId = 'review'): Promise<void> {
    await status(
        {
            status: 'needs-you',
            requests: [
                {
                    requestId: `request-${createdAt}`,
                    itemId: `item-${createdAt}`,
                    kind: 'approval',
                    createdAt,
                    approval: { toolName: 'Bash', subject: 'bun test', command: 'bun test', description: null, canAllowAlways: false }
                }
            ]
        },
        chatId
    );
    jest.advanceTimersByTime(1_000);
    await soundsSettled();
}

function bodies(): (string | undefined)[] {
    return shown.map((notification) => notification.options.body);
}

async function start(): Promise<void> {
    stops.push(startAgentNotifications(() => 0));
    await soundsSettled();
}

beforeEach(async () => {
    const fake = fakeNotifications();
    shown = fake.raised;
    played = [];
    infos = [];
    stops = [];
    locks = new FakeLocks();
    machine = new FakeMachine();
    machine.answer('chat.list', () => ({ chats: infos }));
    machine.answer('project.sidebar', () => ({
        projects: [
            { summary: HERE, views: projectSidebarViews([MAIN], []) },
            { summary: THERE, views: projectSidebarViews([REVIEW, BUILD], []) }
        ]
    }));
    workspace = await openFakeWorkspace(machine, { views: [MAIN] }, { activeViewId: MAIN.id, views: {} });
    machine.answer('project.list', () => ({ projects: [HERE, THERE] }));
    machine.answer('project.open', ({ projectId }) => {
        const [summary, views] = projectId === THERE.projectId ? [THERE, [REVIEW, BUILD]] : [HERE, [MAIN]];

        return {
            summary,
            document: { version: 3 as const, rev: 1, name: summary.name, color: summary.color, views },
            local: { activeViewId: views[0]!.id, views: {} }
        };
    });
    useProjectList.getState().setProjects(ENDPOINT, [HERE, THERE]);

    const { notifyEvents, soundPack, projectSounds } = useSettings.getState();
    useSettings.setState({ notifyEvents: { question: true, alert: true, limit: true, error: true, finished: true }, soundPack: 'marimba-low' });
    stops.push(() => useSettings.setState({ notifyEvents, soundPack, projectSounds }));

    jest.useFakeTimers();
    stops.push(() => jest.useRealTimers());
    stops.push(setSoundPorts({ play: recordPlayed(played), now: () => 0 }));
    replaceGlobal(window, 'Notification', fake.Notification);
    replaceGlobal(globalThis, 'Notification', fake.Notification);
    replaceGlobal(navigator, 'locks', locks);
    replaceGlobal(document, 'hasFocus', () => false);
});

afterEach(() => {
    for (const stop of stops.toReversed()) {
        stop();
    }

    usePromptFront.setState({ request: null });
    workspace.close();
});

describe('an agent in an open project that is not on screen', () => {
    test('announces a finished turn in the sound of its project, and a click opens the project and the node', async () => {
        useSettings.setState({ projectSounds: { [endpointKey(ENDPOINT, THERE.projectId)]: { pack: 'kalimba' } } });
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle' });

        expect(shown).toHaveLength(1);
        expect(shown[0]).toMatchObject({ title: 'Review', options: { body: 'Finished' } });
        expect(played).toEqual(['kalimba/trio.wav']);

        shown[0]!.onclick?.();
        jest.useRealTimers();
        await until(() => usePromptFront.getState().request !== null);

        expect(useProject.getState().current?.projectId).toBe(THERE.projectId);
        expect(usePromptFront.getState().request?.nodeId).toBe('review');
    });

    test('announces a wait with what it asks, and withdraws it once the agent goes on', async () => {
        await start();
        await status({ status: 'running' });
        await waits();

        expect(bodies()).toEqual(['Wants to run: bun test']);
        await status({ status: 'running' });
        expect(shown[0]!.closed).toBe(true);

        await waits(2);
        expect(bodies()).toEqual(['Wants to run: bun test', 'Wants to run: bun test']);
    });

    test('says nothing of a wait that was there when the window started', async () => {
        infos = [chatInfoOf('review', { status: 'needs-you' })];
        await start();
        await waits();

        expect(shown).toEqual([]);
    });

    test('says nothing for a project a person closed here', async () => {
        useProjectList.getState().setProjects(ENDPOINT, [HERE, { ...THERE, closedAt: 1 }]);
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle' });

        expect(shown).toEqual([]);
    });

    test('tells a usage limit from a finished turn, and an agent that starts in a shell from both', async () => {
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle', limit: { kind: 'usage' } });
        expect(bodies()).toEqual(['Stopped on a usage limit']);

        await terminal(null);
        await terminal({ status: 'idle' });
        expect(shown).toHaveLength(1);

        await terminal({ status: 'running' });
        await terminal({ status: 'idle' });
        expect(bodies()).toEqual(['Stopped on a usage limit', 'Finished']);
    });

    test('says that a turn failed, though its chat reads idle', async () => {
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle', failure: { at: 1, kind: 'error' } });
        expect(bodies()).toEqual(['Stopped with an error']);
    });

    test('a wait is not announced again when its project comes on screen', async () => {
        await start();
        await status({ status: 'running' });
        await waits();
        expect(shown).toHaveLength(1);

        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        await soundsSettled();
        jest.advanceTimersByTime(5_000);
        await soundsSettled();

        expect(useProject.getState().current?.projectId).toBe(THERE.projectId);
        expect(shown).toHaveLength(1);
        expect(shown[0]!.closed).toBe(false);
    });
});

describe('a chat of Home', () => {
    const CHAT = 'home-chat';

    beforeEach(() => {
        keepHomeChats(ENDPOINT, [CHAT]);
        stops.push(() => {
            useHome.setState({ chats: {}, shown: null });
            localStorage.removeItem(HOME_CHATS_STORAGE_KEY);
        });
    });

    test('announces its end and its question while a project is on screen, and a click opens Home', async () => {
        await start();
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        await status({ status: 'running' }, CHAT);
        await waits(1, CHAT);

        expect(shown.map(({ title, options }) => [title, options.body])).toEqual([
            ['Home', 'Finished'],
            ['Home', 'Wants to run: bun test']
        ]);
        expect(played).toHaveLength(2);

        shown[1]!.onclick?.();
        jest.useRealTimers();
        await until(() => windowWorkspace() === null);
    });

    test('says nothing while the person looks at Home, and speaks once the window is behind another', async () => {
        useHome.setState({ shown: ENDPOINT });
        replaceGlobal(document, 'hasFocus', () => true);
        await start();
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        expect(shown).toEqual([]);

        replaceGlobal(document, 'hasFocus', () => false);
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        expect(bodies()).toEqual(['Finished']);
    });

    test('is left to the window that shows Home', async () => {
        // One that shows the Home of another machine says nothing about this chat.
        locks.held.push({ name: 'ruimte-shown-home-elsewhere', mode: 'shared' });
        await start();
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        expect(bodies()).toEqual(['Finished']);

        locks.held.push({ name: `ruimte-shown-home-${ENDPOINT}`, mode: 'shared' });
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        expect(bodies()).toEqual(['Finished']);
    });

    test('follows the settings, and a chat of another device says nothing here', async () => {
        useSettings.setState({ notifyEvents: { ...useSettings.getState().notifyEvents, finished: false } });
        await start();
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        await status({ status: 'running' }, 'home-of-the-phone');
        await waits(1, 'home-of-the-phone');

        expect(shown).toEqual([]);
    });

    test('opens the Home it is of, also when Home was set to a machine it never read', async () => {
        useHome.setState({ machine: 'needs-an-update' });
        stops.push(() => {
            useHome.setState({ machine: null });
            localStorage.removeItem(HOME_MACHINE_STORAGE_KEY);
        });
        await start();
        await status({ status: 'running' }, CHAT);
        await status({ status: 'idle' }, CHAT);
        shown[0]!.onclick?.();

        expect(useHome.getState().machine).toBe(ENDPOINT);
        jest.useRealTimers();
        await until(() => windowWorkspace() === null);
    });

    test('is no news of an auxiliary window, which never shows Home', async () => {
        setAuxWindowId('w1');
        stops.push(() => setAuxWindowId(undefined));
        await start();
        machine.emit('push.notification', { projectId: 'chats', viewId: CHAT, nodeId: CHAT, title: 'Home', body: 'The build is ready.' });
        await soundsSettled();

        expect(shown).toEqual([]);
    });

    test('opens Home for what its agent wanted the person to know', async () => {
        await start();
        machine.emit('push.notification', { projectId: 'chats', viewId: CHAT, nodeId: CHAT, title: 'Home', body: 'The build is ready.' });
        await soundsSettled();
        expect(bodies()).toEqual(['The build is ready.']);

        shown[0]!.onclick?.();
        jest.useRealTimers();
        await until(() => windowWorkspace() === null);
    });
});

describe('a sub-agent in no view', () => {
    const HELPER = 'helper';

    beforeEach(() => {
        useTasks.getState().putTask(ENDPOINT, taskOf('tests', { projectId: THERE.projectId, parentId: REVIEW.id, childId: HELPER }));
        stops.push(() => useTasks.getState().forget(ENDPOINT));
    });

    test('announces its question under the agent it works for, and a click opens that agent', async () => {
        await start();
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);
        expect(shown.map(({ title, options }) => [title, options.body])).toEqual([['Review', 'Wants to run: bun test']]);

        shown[0]!.onclick?.();
        jest.useRealTimers();
        await until(() => usePromptFront.getState().request !== null);
        expect(useProject.getState().current?.projectId).toBe(THERE.projectId);
        expect(usePromptFront.getState().request?.nodeId).toBe('review');
    });

    test('says nothing of its finished turn, nor while a person put it or its agent aside', async () => {
        await start();
        await status({ status: 'running' }, HELPER);
        await status({ status: 'idle' }, HELPER);
        useSnoozes.setState({ byKey: { [endpointKey(ENDPOINT, REVIEW.id)]: 60_000 } });
        stops.push(() => useSnoozes.setState({ byKey: {} }));
        await waits(1, HELPER);
        await status({ status: 'running' }, HELPER);
        useSnoozes.setState({ byKey: { [endpointKey(ENDPOINT, HELPER)]: 60_000 } });
        await waits(2, HELPER);

        expect(shown).toEqual([]);
    });

    test('says nothing while the person looks at its agent', async () => {
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        replaceGlobal(document, 'hasFocus', () => true);
        await start();
        await waits(1, HELPER);
        expect(shown).toEqual([]);

        replaceGlobal(document, 'hasFocus', () => false);
        await status({ status: 'running' }, HELPER);
        await waits(2, HELPER);
        expect(bodies()).toEqual(['Wants to run: bun test']);
    });
});

describe('a sub-agent in no view that was given no task', () => {
    const HELPER = 'helper';
    const opened = (nodeId: string, openedBy: string) => ({ projectId: THERE.projectId, nodeId, openedBy });

    async function startWithTasks(): Promise<void> {
        stops.push(startTaskWatch(), () => useTasks.getState().forget(ENDPOINT));
        await start();
    }

    test('announces its question under the agent that opened it, and a click opens that agent', async () => {
        machine.answer('task.list', ({ projectId }) => ({ tasks: [], agents: projectId === THERE.projectId ? [opened(HELPER, REVIEW.id)] : [] }));
        await startWithTasks();
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);
        expect(shown.map(({ title, options }) => [title, options.body])).toEqual([['Review', 'Wants to run: bun test']]);

        shown[0]!.onclick?.();
        jest.useRealTimers();
        await until(() => usePromptFront.getState().request !== null);
        expect(usePromptFront.getState().request?.nodeId).toBe('review');
    });

    test('announces its question while the person looks at its parent, which does not show it', async () => {
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        replaceGlobal(document, 'hasFocus', () => true);
        machine.answer('task.list', () => ({ tasks: [], agents: [opened(HELPER, REVIEW.id)] }));
        await startWithTasks();
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);

        expect(bodies()).toEqual(['Wants to run: bun test']);
    });

    test('announces the question of one opened later, also by a sub-agent that has a task', async () => {
        machine.answer('task.list', () => ({ tasks: [], agents: [] }));
        await startWithTasks();
        useTasks.getState().putTask(ENDPOINT, taskOf('tests', { projectId: THERE.projectId, parentId: REVIEW.id, childId: HELPER }));
        machine.emit('agent.opened', { agent: opened('scout', HELPER) });
        await waits(1, 'scout');

        expect(shown.map(({ title }) => title)).toEqual(['Review']);
    });

    test('stays quiet on a machine that does not name its parent, where one with a task is still announced', async () => {
        machine.answer('task.list', ({ projectId }) => ({
            tasks: projectId === THERE.projectId ? [taskOf('tests', { projectId, parentId: REVIEW.id, childId: 'tasked' })] : []
        }));
        await startWithTasks();
        await waits(1, HELPER);
        expect(shown).toEqual([]);

        await waits(2, 'tasked');
        expect(bodies()).toEqual(['Wants to run: bun test']);
    });
});

describe('a hidden agent that the run of a routine opened', () => {
    const RUN_CHAT = 'run-chat';
    const HELPER = 'helper';

    async function startWithRun(projectId: string): Promise<void> {
        const run = routineRun('run-1', 26, { state: 'running', projectId, chatId: RUN_CHAT });
        machine.answer('routine.list', () => ({ routines: [routineEntry('morning', 'Morning check', { projectId, runs: [run] })], revs: {}, timeZone: AMS }));
        machine.answer('task.list', ({ projectId: asked }) => ({
            tasks: [],
            agents: asked === projectId ? [{ projectId, nodeId: HELPER, openedBy: RUN_CHAT }] : []
        }));
        stops.push(startTaskWatch(), () => useTasks.getState().forget(ENDPOINT));
        stops.push(startRoutineWatch(), () => useRoutineLists.setState({ lists: {} }));
        await start();
    }

    test.each([HERE, THERE])('announces its question under the routine, and a click opens the run ($name)', async ({ projectId }) => {
        stops.push(() => useRoutinesStage.setState({ open: false, routine: null, runId: null }));
        await startWithRun(projectId);
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);
        expect(shown.map(({ title, options }) => [title, options.body])).toEqual([['Morning check', 'Wants to run: bun test']]);

        shown[0]!.onclick?.();
        jest.useRealTimers();
        await until(() => useRoutinesStage.getState().open);
        expect(useProject.getState().current?.projectId).toBe(projectId);
        expect(useRoutinesStage.getState()).toMatchObject({ routine: { projectId, routineId: 'morning' }, runId: 'run-1' });
    });

    test('is left to the window that has its project, and not to an auxiliary one', async () => {
        const shownThere = { name: THERE_SHOWN_LOCK, mode: 'shared' };
        const mainThere = { name: THERE_MAIN_LOCK, mode: 'shared' };
        locks.held.push(shownThere, mainThere);
        await startWithRun(THERE.projectId);
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);
        expect(shown).toEqual([]);

        locks.held.splice(locks.held.indexOf(mainThere), 1);
        await status({ status: 'running' }, HELPER);
        await waits(2, HELPER);
        expect(bodies()).toEqual(['Wants to run: bun test']);
    });

    test('is announced by the main window after tabs were turned on beside an auxiliary window, and the project opens there', async () => {
        const auxTabs: string[] = [];
        const { projectNavigation } = useSettings.getState();
        stops.push(() => useSettings.setState({ projectNavigation }));
        stops.push(removeDesktop);
        useSettings.setState({ projectNavigation: 'switcher' });

        // This page is the auxiliary window first, and the locks it holds stay behind for the main window.
        installDesktop({
            holdTabs: async (keys) => {
                auxTabs.splice(0, auxTabs.length, ...keys);

                return keys;
            }
        });
        setAuxWindowId('w1');
        stops.push(() => setAuxWindowId(undefined));
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        const stopAuxTabs = startWindowTabs();
        const stopAuxLocks = holdWindowProjects();
        useSettings.setState({ projectNavigation: 'tabs' });
        await soundsSettled();
        const ofAux = locks.held.map((lock) => ({ ...lock }));
        const keptByAux = [...auxTabs];
        stopAuxLocks();
        stopAuxTabs();
        await soundsSettled();
        expect(ofAux.map(({ name }) => name)).toContain(THERE_SHOWN_LOCK);

        installDesktop({
            holdTabs: async (keys) => keys.filter((key) => !keptByAux.includes(key)),
            claimWindow: async (key) => key === null || !keptByAux.includes(key)
        });
        setAuxWindowId(null);
        await enterWorkspace(ENDPOINT, { projectId: HERE.projectId });
        locks.held.push(...ofAux);
        stops.push(startWindowTabs());
        await startWithRun(THERE.projectId);
        await status({ status: 'running' }, HELPER);
        await waits(1, HELPER);
        expect(bodies()).toEqual(['Wants to run: bun test']);

        jest.useRealTimers();
        expect(await openProject(ENDPOINT, THERE.projectId)).toBe('done');
        expect(useWindowTabs.getState().tabs.keys).toEqual([HERE, THERE].map(({ projectId }) => endpointKey(ENDPOINT, projectId)));
    });

    test('says nothing of the run itself', async () => {
        await startWithRun(THERE.projectId);
        await status({ status: 'running' }, RUN_CHAT);
        await waits(1, RUN_CHAT);
        await status({ status: 'idle' }, RUN_CHAT);

        expect(shown).toEqual([]);
    });
});

describe('several windows', () => {
    test('an alert is raised while its chat is on screen in a window without the focus', async () => {
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        await start();
        await start();
        machine.emit('push.notification', { projectId: THERE.projectId, viewId: REVIEW.id, nodeId: REVIEW.id, title: 'Review', body: 'Done.' });
        await soundsSettled();

        expect(bodies()).toEqual(['Done.']);
    });

    test.each(['helper', 'review'])('an auxiliary window leaves %s to the main window, which has the view it is in', async (chatId) => {
        useTasks.getState().putTask(ENDPOINT, taskOf('tests', { projectId: THERE.projectId, parentId: REVIEW.id, childId: 'helper' }));
        stops.push(() => useTasks.getState().forget(ENDPOINT));
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        useDocument.getState().setActiveView(BUILD.id);
        useDocument.getState().closeViewTab(REVIEW.id);
        setAuxWindowId('w1');
        stops.push(() => setAuxWindowId(undefined));
        provideViewHomes({ elsewhere: () => true, reach: () => undefined });
        stops.push(() => provideViewHomes(null));
        const main = { name: THERE_MAIN_LOCK, mode: 'shared' };
        locks.held.push(main);
        await start();
        await waits(1, chatId);
        expect(shown).toEqual([]);

        await terminal({ status: 'running' });
        await terminal({ status: 'idle', updatedAt: 2 });
        expect(bodies()).toEqual(['Finished']);

        // With the main window on another project nobody else speaks for this one.
        locks.held.splice(locks.held.indexOf(main), 1);
        await status({ status: 'running' }, chatId);
        await waits(2, chatId);
        expect(bodies()).toEqual(['Finished', 'Wants to run: bun test']);
    });

    test('the main window leaves an agent to the auxiliary window that has its view', async () => {
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        useDocument.getState().setActiveView(BUILD.id);
        useDocument.getState().closeViewTab(REVIEW.id);
        provideViewHomes({ elsewhere: (viewId) => viewId === REVIEW.id, reach: () => undefined });
        stops.push(() => provideViewHomes(null));
        await start();
        await waits();

        expect(shown).toEqual([]);
        expect(locks.held.map((lock) => lock.name)).toContain(THERE_MAIN_LOCK);
    });

    test('the main window speaks for a hidden chat, which can stand in no cell', async () => {
        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        useDocument.setState({ views: [BUILD, { ...REVIEW, hidden: true } as ProjectView] });
        await start();
        await waits();

        expect(bodies()).toEqual(['Wants to run: bun test']);
    });

    test('a project another window has is left to that window', async () => {
        locks.held.push({ name: THERE_LOCK, mode: 'shared' });
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle' });
        await waits();

        expect(shown).toEqual([]);
        expect(locks.held.map((lock) => lock.name)).toContain(`ruimte-shown-project-${endpointKey(ENDPOINT, HERE.projectId)}`);
    });

    test('a project this window has as a tab is left to the window that shows it, and to no other', async () => {
        const { tabs } = useWindowTabs.getState();
        const keys = [HERE, THERE].map(({ projectId }) => endpointKey(ENDPOINT, projectId));
        useWindowTabs.setState({ tabs: { ...tabs, keys, active: keys[0]! } });
        stops.push(() => useWindowTabs.setState({ tabs }));

        const shownThere = { name: THERE_SHOWN_LOCK, mode: 'shared' };
        locks.held.push({ name: THERE_LOCK, mode: 'shared' }, shownThere);
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle' });
        await waits();
        expect(shown).toEqual([]);

        locks.held.splice(locks.held.indexOf(shownThere), 1);
        await status({ status: 'running' });
        await status({ status: 'idle' });
        expect(bodies()).toEqual(['Finished']);
    });

    test('a turn that ends within a second of the one before is news of its own', async () => {
        const usage = { ...chatInfoOf('review').usage };
        await start();
        await start();
        await status({ status: 'running', usage });
        await status({ status: 'idle', usage: { ...usage, turns: 1 } });
        await status({ status: 'running', usage: { ...usage, turns: 1 } });
        await status({ status: 'idle', usage: { ...usage, turns: 2 } });
        expect(bodies()).toEqual(['Finished', 'Finished']);

        await terminal({ status: 'running', updatedAt: 1 });
        await terminal({ status: 'idle', updatedAt: 2 });
        await terminal({ status: 'running', updatedAt: 3 });
        await terminal({ status: 'idle', updatedAt: 4 });
        expect(shown).toHaveLength(4);
    });

    test('of two windows that both hear of it one raises the notification, for a wait of either project', async () => {
        await start();
        await start();
        await status({ status: 'running' });
        await status({ status: 'idle' });
        expect(bodies()).toEqual(['Finished']);

        await status({ status: 'running' });
        await waits();
        expect(bodies()).toEqual(['Finished', 'Wants to run: bun test']);

        // A later wait of the same agent is news again, also while the claim on the one before it stands.
        await status({ status: 'running' });
        await waits(2);
        expect(shown).toHaveLength(3);

        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        await soundsSettled();
        await status({ status: 'running' });
        await status({ status: 'idle' });
        expect(shown).toHaveLength(4);
    });
});
