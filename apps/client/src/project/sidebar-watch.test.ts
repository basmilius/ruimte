import { afterEach, describe, expect, jest, test } from 'bun:test';
import type { EventMap, EventType, RequestMap, RequestType } from '@ruimte/contracts';
import { EventLink } from '../../testing/event-link';
import { settleAll } from '../../testing/settle';
import { SidebarWatch, type SidebarWatchOptions } from './sidebar-watch';

const USAGE = { turns: 0 };

class FakeTransport extends EventLink {
    calls: string[] = [];
    payloads: Array<[string, unknown]> = [];
    answer: (type: RequestType) => unknown = (type) =>
        type === 'project.sidebar' ? { projects: [] } : type === 'session.list' ? { sessions: [] } : { chats: [] };
    async request<T extends RequestType>(type: T, payload: RequestMap[T]['payload']): Promise<RequestMap[T]['result']> {
        this.calls.push(type);
        this.payloads.push([type, payload]);
        return (await this.answer(type)) as RequestMap[T]['result'];
    }
    /* Takes a part of the payload, only what the sidebar reads. */
    override emit(event: EventType, value: unknown): void {
        super.emit(event, value as EventMap[EventType]);
    }
    /* Dropped and on its first try back (`attempts` 1), or with that try failed too (2), as `LinkTransport` counts them. */
    drop(attempts: number) {
        Object.assign(this, { connection: { status: 'closed', attempts } });
        this.setStatus('closed');
    }
}

function summary(projectId: string) {
    return { projectId, name: projectId, color: 'blue', folder: `/${projectId}`, lastOpenedAt: 0, closedAt: null, available: true };
}

/* A machine that lists the project `p1` without views, sessions or chats. */
function listsOneProject(type: RequestType): unknown {
    return type === 'project.sidebar' ? { projects: [{ summary: summary('p1'), views: [] }] } : type === 'session.list' ? { sessions: [] } : { chats: [] };
}

const watchers: SidebarWatch[] = [];
function watch(transport: FakeTransport, options: SidebarWatchOptions = {}) {
    const watcher = new SidebarWatch(transport, { polls: () => true, ...options });
    watchers.push(watcher);
    return watcher;
}
afterEach(() => {
    watchers.splice(0).forEach((watcher) => watcher.dispose());
    jest.useRealTimers();
});

describe('background sidebar updates', () => {
    test('dates a wait from its oldest request and keeps a requestless terminal at its first known date', async () => {
        const transport = new FakeTransport();
        let updatedAt = 100;
        transport.answer = (type) =>
            type === 'session.list'
                ? { sessions: [{ sessionId: 'terminal', exited: false, agent: { live: true, status: 'needs-you', updatedAt } }] }
                : type === 'chat.list'
                  ? { chats: [{ chatId: 'chat', usage: USAGE, status: 'needs-you', requests: [{ createdAt: 80 }, { createdAt: 40 }] }] }
                  : { projects: [] };
        const watcher = watch(transport);
        await settleAll();
        expect(watcher.getSnapshot().waitingSince).toEqual({ 'terminal:terminal': 100, 'chat:chat': 40 });
        updatedAt = 200;
        watcher.refresh();
        await settleAll();
        expect(watcher.getSnapshot().waitingSince['terminal:terminal']).toBe(100);
        transport.emit('session.status', { sessionId: 'terminal', agent: { status: 'needs-you', updatedAt: 300, requests: [{ createdAt: 50 }] } });
        expect(watcher.getSnapshot().waitingSince['terminal:terminal']).toBe(50);
        transport.emit('session.status', { sessionId: 'terminal', agent: { status: 'running', updatedAt: 400 } });
        expect(watcher.getSnapshot().waitingSince['terminal:terminal']).toBeUndefined();
        transport.emit('session.status', { sessionId: 'terminal', agent: { status: 'needs-you', updatedAt: 500 } });
        expect(watcher.getSnapshot().waitingSince['terminal:terminal']).toBe(500);
    });

    test.each([
        { status: 'needs-you', expected: 30 },
        { status: 'running', expected: undefined }
    ])('a newer $status event wins over a pending list for the date as well as status', async ({ status, expected }) => {
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();
        transport.emit('chat.status', { chatId: 'chat', info: { usage: USAGE, status: 'needs-you', requests: [{ createdAt: 10 }] } });
        let reply: (value: unknown) => void = () => {};
        transport.answer = (type) =>
            type === 'chat.list'
                ? new Promise((resolve) => {
                      reply = resolve;
                  })
                : type === 'project.sidebar'
                  ? { projects: [] }
                  : { sessions: [] };
        watcher.refresh();
        transport.emit('chat.status', { chatId: 'chat', info: { usage: USAGE, status, requests: [{ createdAt: 30 }] } });
        reply({ chats: [{ chatId: 'chat', usage: USAGE, status: 'needs-you', requests: [{ createdAt: 20 }] }] });
        await settleAll();
        expect(watcher.getSnapshot().statuses['chat:chat']).toBe(status);
        expect<number | undefined>(watcher.getSnapshot().waitingSince['chat:chat']).toBe(expected);
    });

    test('loads statuses without opening projects or attaching sessions', async () => {
        const transport = new FakeTransport();
        transport.answer = (type) =>
            type === 'project.sidebar'
                ? { projects: [] }
                : type === 'session.list'
                  ? { sessions: [{ sessionId: 'terminal', exited: false, agent: { live: true, status: 'needs-you' } }] }
                  : { chats: [{ chatId: 'chat', usage: USAGE, status: 'running' }] };
        const watcher = watch(transport);
        await settleAll();
        expect(watcher.getSnapshot().state).toBe('ready');
        expect(watcher.getSnapshot().statuses).toEqual({ 'terminal:terminal': 'needs-you', 'chat:chat': 'running' });
        expect(transport.calls).toEqual(['project.sidebar', 'session.list', 'chat.list']);
        transport.emit('chat.status', { chatId: 'chat', info: { usage: USAGE, status: 'needs-you' } });
        expect(watcher.getSnapshot().statuses['chat:chat']).toBe('needs-you');
        transport.emit('session.status', { sessionId: 'terminal', agent: { status: 'idle' } });
        expect(watcher.getSnapshot().statuses['terminal:terminal']).toBe('idle');
    });

    test('keeps what a chat stopped on from the list and from events, and tells nobody of an equal one', async () => {
        const transport = new FakeTransport();
        const paused = { usage: USAGE, status: 'idle', limit: { kind: 'usage', resetsAt: 50 }, resumeAt: 60 };
        transport.answer = (type) =>
            type === 'chat.list'
                ? { chats: [{ chatId: 'failed', usage: USAGE, status: 'idle', failure: { at: 1, kind: 'error' } }] }
                : type === 'session.list'
                  ? { sessions: [] }
                  : { projects: [] };
        const watcher = watch(transport);
        await settleAll();
        expect(watcher.getSnapshot().stops).toEqual({ 'chat:failed': { state: 'failed', kind: 'error', at: 1 } });

        let told = 0;
        watcher.subscribe(() => told++);
        transport.emit('chat.status', { chatId: 'paused', info: paused });
        transport.emit('chat.status', { chatId: 'paused', info: structuredClone(paused) });
        expect(told).toBe(1);
        expect(watcher.getSnapshot().stops['chat:paused']).toEqual({ state: 'paused', limit: { kind: 'usage', resetsAt: 50 }, resumeAt: 60 });

        transport.emit('chat.status', { chatId: 'failed', info: { usage: USAGE, status: 'running' } });
        expect(watcher.getSnapshot().stops['chat:failed']).toBeUndefined();
    });

    test('asks for the chats without their command lists, and reads a full answer of an older machine all the same', async () => {
        const transport = new FakeTransport();
        transport.answer = (type) =>
            type === 'chat.list'
                ? {
                      chats: [
                          { chatId: 'chat', usage: USAGE, status: 'needs-you', requests: [{ createdAt: 40 }], slashCommands: [{ name: 'review' }], skills: [] }
                      ]
                  }
                : type === 'project.sidebar'
                  ? { projects: [] }
                  : { sessions: [] };
        const watcher = watch(transport);
        await settleAll();
        expect(transport.payloads).toContainEqual(['chat.list', { omitCommands: true }]);
        expect(watcher.getSnapshot().statuses['chat:chat']).toBe('needs-you');
        expect(watcher.getSnapshot().waitingSince['chat:chat']).toBe(40);
    });

    test('disconnects invalidate in-flight results and a reconnect loads fresh data', async () => {
        const transport = new FakeTransport();
        let reply: (value: unknown) => void = () => {};
        transport.answer = (type) =>
            type === 'project.sidebar'
                ? new Promise((resolve) => {
                      reply = resolve;
                  })
                : type === 'chat.list'
                  ? { chats: [] }
                  : { sessions: [] };
        const watcher = watch(transport);
        transport.setStatus('closed');
        reply({ projects: [] });
        await settleAll();
        expect(watcher.getSnapshot().state).toBe('offline');
        transport.answer = (type) => (type === 'project.sidebar' ? { projects: [] } : type === 'chat.list' ? { chats: [] } : { sessions: [] });
        transport.setStatus('open');
        await settleAll();
        expect(watcher.getSnapshot().state).toBe('ready');
    });

    test('a read list stays up through a drop shorter than the grace and is asked again once the link is back', async () => {
        jest.useFakeTimers();
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();
        const states: string[] = [];
        watcher.subscribe(() => states.push(watcher.getSnapshot().state));

        transport.drop(1);
        jest.advanceTimersByTime(2_999);
        transport.calls = [];
        transport.setStatus('open');
        await settleAll();
        jest.advanceTimersByTime(10_000);

        expect(watcher.getSnapshot().state).toBe('ready');
        expect(states).toEqual([]);
        expect(transport.calls).toEqual(['project.sidebar', 'session.list', 'chat.list']);
    });

    test('a drop that outlasts the grace shows the machine offline', async () => {
        jest.useFakeTimers();
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();

        transport.drop(1);
        jest.advanceTimersByTime(2_999);
        expect(watcher.getSnapshot().state).toBe('ready');

        jest.advanceTimersByTime(1);
        expect(watcher.getSnapshot().state).toBe('offline');
    });

    test('a failed try back shows the machine offline before the grace is over', async () => {
        jest.useFakeTimers();
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();

        transport.drop(1);
        transport.drop(2);

        expect(watcher.getSnapshot().state).toBe('offline');
    });

    test('a fresh socket is asked in the turn it opens, so the lists ride on what other clients ask then', async () => {
        const transport = new FakeTransport();
        watch(transport);
        await settleAll();
        transport.setStatus('closed');
        transport.calls = [];
        transport.setStatus('open');
        expect(transport.calls).toEqual(['project.sidebar', 'session.list', 'chat.list']);
    });

    test('a change to a listed project takes its rows from the document without asking', async () => {
        const transport = new FakeTransport();
        transport.answer = listsOneProject;
        const watcher = watch(transport);
        await settleAll();
        const before = transport.calls.length;
        transport.emit('project.changed', {
            projectId: 'p1',
            document: { views: [{ id: 'chat', kind: 'chat', name: 'Discussion', node: { provider: 'claude' } }], shared: ['chat'], flags: { chat: 'red' } }
        });
        await settleAll();
        expect(transport.calls).toHaveLength(before);
        expect(watcher.getSnapshot().projects[0]?.views).toEqual([
            expect.objectContaining({ id: 'chat', name: 'Discussion', shared: true, flag: 'red', self: expect.objectContaining({ id: 'chat', kind: 'chat' }) })
        ]);
    });

    test('a project the sidebar does not list yet asks for the projects alone', async () => {
        const transport = new FakeTransport();
        watch(transport);
        await settleAll();
        transport.calls = [];
        transport.emit('project.changed', { projectId: 'new', document: { views: [], shared: [] } });
        await settleAll();
        expect(transport.calls).toEqual(['project.sidebar']);
        transport.emit('project.summary', { summary: summary('other') });
        await settleAll();
        expect(transport.calls).toEqual(['project.sidebar', 'project.sidebar']);
    });

    test('a new summary of a listed project is taken as it comes, and a closed one asks again', async () => {
        const transport = new FakeTransport();
        transport.answer = listsOneProject;
        const watcher = watch(transport);
        await settleAll();
        transport.calls = [];
        transport.emit('project.summary', { summary: { ...summary('p1'), name: 'Renamed' } });
        await settleAll();
        expect(transport.calls).toEqual([]);
        expect(watcher.getSnapshot().projects[0]?.summary.name).toBe('Renamed');
        transport.emit('project.summary', { summary: { ...summary('p1'), closedAt: 1 } });
        await settleAll();
        expect(transport.calls).toEqual(['project.sidebar']);
    });

    test('a client that does not hold a listed project takes its new rows from the summary without asking', async () => {
        const transport = new FakeTransport();
        transport.answer = listsOneProject;
        const watcher = watch(transport);
        await settleAll();
        transport.calls = [];
        const row = {
            id: 'chat',
            name: 'Discussion',
            kind: 'chat' as const,
            icon: null,
            provider: 'claude' as const,
            path: null,
            shared: false,
            nodes: [],
            self: null
        };
        transport.emit('project.summary', { summary: summary('p1'), views: [row] });
        await settleAll();
        expect(transport.calls).toEqual([]);
        expect(watcher.getSnapshot().projects[0]?.views).toEqual([row]);
        transport.emit('project.summary', { summary: { ...summary('p1'), name: 'Renamed' } });
        await settleAll();
        expect(watcher.getSnapshot().projects[0]).toMatchObject({ summary: { name: 'Renamed' }, views: [row] });
    });

    test('a changed list of sessions asks for the sessions alone, and a burst waits for the round that is out', async () => {
        const transport = new FakeTransport();
        watch(transport);
        await settleAll();
        transport.calls = [];
        transport.emit('session.list-changed', {});
        transport.emit('session.list-changed', {});
        transport.emit('session.list-changed', {});
        expect(transport.calls).toEqual(['session.list']);
        await settleAll();
        expect(transport.calls).toEqual(['session.list', 'session.list']);
    });

    test('a status an event set while the list was out stays, and the list replaces only its own kind', async () => {
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();
        transport.emit('chat.status', { chatId: 'chat', info: { usage: USAGE, status: 'needs-you' } });
        let reply: (value: unknown) => void = () => {};
        transport.answer = () =>
            new Promise((resolve) => {
                reply = resolve;
            });
        transport.emit('session.list-changed', {});
        await settleAll();
        transport.emit('session.status', { sessionId: 'fresh', agent: { status: 'idle' } });
        reply({
            sessions: [
                { sessionId: 'fresh', exited: false, agent: { live: true, status: 'running' } },
                { sessionId: 'other', exited: true }
            ]
        });
        await settleAll();
        expect(watcher.getSnapshot().statuses).toEqual({ 'chat:chat': 'needs-you', 'terminal:fresh': 'idle', 'terminal:other': 'error' });
    });

    test('an unchanged status still wins over a list that was already in flight', async () => {
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();
        transport.emit('session.status', { sessionId: 'fresh', agent: { status: 'idle' } });
        const snapshot = watcher.getSnapshot();
        let notifications = 0;
        watcher.subscribe(() => notifications++);
        let reply: (value: unknown) => void = () => {};
        transport.answer = () =>
            new Promise((resolve) => {
                reply = resolve;
            });
        transport.emit('session.list-changed', {});
        transport.emit('session.status', { sessionId: 'fresh', agent: { status: 'idle' } });
        expect(watcher.getSnapshot()).toBe(snapshot);
        reply({ sessions: [{ sessionId: 'fresh', exited: false, agent: { live: true, status: 'running' } }] });
        await settleAll();
        expect(watcher.getSnapshot().statuses['terminal:fresh']).toBe('idle');
        expect(notifications).toBe(0);
    });

    test('equal summary rows keep the snapshot while a changed name reaches listeners', async () => {
        const transport = new FakeTransport();
        transport.answer = listsOneProject;
        const watcher = watch(transport);
        await settleAll();
        const snapshot = watcher.getSnapshot();
        let notifications = 0;
        watcher.subscribe(() => notifications++);
        transport.emit('project.summary', { summary: summary('p1'), views: [] });
        expect(watcher.getSnapshot()).toBe(snapshot);
        expect(notifications).toBe(0);
        transport.emit('project.summary', { summary: { ...summary('p1'), name: 'Renamed' } });
        expect(watcher.getSnapshot().projects[0]?.summary.name).toBe('Renamed');
        expect(notifications).toBe(1);
    });

    test('only a page that polls asks, and then for the projects alone', async () => {
        jest.useFakeTimers();
        let polls = false;
        const transport = new FakeTransport();
        watch(transport, { polls: () => polls });
        await settleAll();
        transport.calls = [];
        jest.advanceTimersByTime(15_000);
        await settleAll();
        expect(transport.calls).toEqual([]);
        polls = true;
        jest.advanceTimersByTime(15_000);
        await settleAll();
        expect(transport.calls).toEqual(['project.sidebar']);
    });

    test('asks a machine that can say so to tell when a project changed, and reads no clock then', async () => {
        jest.useFakeTimers();
        const transport = new FakeTransport();
        Object.assign(transport, { connection: { features: ['project.watch'] } });
        const watcher = watch(transport);
        await settleAll();
        expect(transport.calls).toContain('project.watch');

        transport.calls = [];
        jest.advanceTimersByTime(60_000);
        await settleAll();
        expect(transport.calls).toEqual([]);

        transport.emit('project.listChanged', { projectId: 'p1' });
        await settleAll();
        expect(transport.calls).toEqual(['project.sidebar']);

        transport.setStatus('closed');
        transport.setStatus('open');
        await settleAll();
        expect(transport.calls.filter((call) => call === 'project.watch')).toHaveLength(1);

        transport.calls = [];
        watcher.dispose();
        expect(transport.calls).toEqual(['project.unwatch']);
    });

    test('disposal removes listeners and timers', async () => {
        jest.useFakeTimers();
        const transport = new FakeTransport();
        const watcher = watch(transport);
        await settleAll();
        watcher.dispose();
        const count = transport.calls.length;
        jest.advanceTimersByTime(30_000);
        transport.emit('session.list-changed', {});
        await settleAll();
        expect(transport.calls).toHaveLength(count);
        expect(transport.listening).toBe(0);
    });
});
