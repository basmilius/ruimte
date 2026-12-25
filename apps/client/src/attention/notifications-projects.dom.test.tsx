import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import { projectSidebarViews, type AgentInfo, type ChatInfo, type ProjectView } from '@ruimte/contracts';
import { useWindowTabs } from '@/project/window-tabs';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useSettings } from '@/state/settings';
import { usePromptFront } from '@/surface/canvas/prompt-stack';
import { enterWorkspace } from '@/workspace/connections';
import { chatInfoOf } from '../../testing/chat-info';
import { until } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';
import { emptyCanvas, projectSummary } from '../../testing/project-fixtures';
import { startAgentNotifications } from './notifications';
import { setSoundPorts } from './sounds';

const ENDPOINT = 'fake-machine';
const HERE = projectSummary('project-atlas', 'Atlas', '/work/atlas');
const THERE = projectSummary('project-borealis', 'Borealis', '/work/borealis');
const MAIN = emptyCanvas();
const REVIEW: ProjectView = { kind: 'chat', id: 'review', name: 'Review', node: {} };
const BUILD: ProjectView = { kind: 'terminal', id: 'build', name: 'Build', node: {} };
const THERE_LOCK = `ruimte-window-project-${endpointKey(ENDPOINT, THERE.projectId)}`;
const THERE_SHOWN_LOCK = `ruimte-shown-project-${endpointKey(ENDPOINT, THERE.projectId)}`;

let machine: FakeMachine;
let workspace: FakeWorkspace;
let shown: FakeNotification[];
let played: string[];
let infos: ChatInfo[];
let locks: FakeLocks;
let stops: (() => void)[];

class FakeNotification {
    static permission = 'granted';
    onclick: (() => void) | null = null;
    closed = false;
    readonly title: string;
    readonly options: NotificationOptions;

    constructor(title: string, options: NotificationOptions) {
        this.title = title;
        this.options = options;
        shown.push(this);
    }

    close(): void {
        this.closed = true;
    }
}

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

async function settled(): Promise<void> {
    await import('./sound-urls');

    for (let i = 0; i < 40; i++) {
        await Promise.resolve();
    }
}

async function status(patch: Partial<ChatInfo>): Promise<void> {
    const info = chatInfoOf('review', patch);
    infos = [info];
    machine.emit('chat.status', { chatId: 'review', info });
    await settled();
}

async function terminal(agent: Partial<AgentInfo> | null): Promise<void> {
    const info: AgentInfo | null =
        agent === null ? null : { kind: 'codex', status: 'idle', live: true, agentSessionId: 'cli', transcriptPath: null, updatedAt: 1, ...agent };
    machine.emit('session.status', { sessionId: 'build', agent: info });
    await settled();
}

async function waits(createdAt = 1): Promise<void> {
    await status({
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
    });
    jest.advanceTimersByTime(1_000);
    await settled();
}

function bodies(): (string | undefined)[] {
    return shown.map((notification) => notification.options.body);
}

async function start(): Promise<void> {
    stops.push(startAgentNotifications(() => 0));
    await settled();
}

beforeEach(async () => {
    shown = [];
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
    stops.push(setSoundPorts({ play: async (url) => void played.push(url.slice(url.lastIndexOf('/sounds/') + 8)), now: () => 0 }));
    replaceGlobal(window, 'Notification', FakeNotification);
    replaceGlobal(globalThis, 'Notification', FakeNotification);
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

    test('a wait is not announced again when its project comes on screen', async () => {
        await start();
        await status({ status: 'running' });
        await waits();
        expect(shown).toHaveLength(1);

        await enterWorkspace(ENDPOINT, { projectId: THERE.projectId });
        await settled();
        jest.advanceTimersByTime(5_000);
        await settled();

        expect(useProject.getState().current?.projectId).toBe(THERE.projectId);
        expect(shown).toHaveLength(1);
        expect(shown[0]!.closed).toBe(false);
    });
});

describe('several windows', () => {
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
        await settled();
        await status({ status: 'running' });
        await status({ status: 'idle' });
        expect(shown).toHaveLength(4);
    });
});
