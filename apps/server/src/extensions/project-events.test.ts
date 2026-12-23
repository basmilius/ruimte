import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import { ProjectViewSchema, type ChatInfo, type ExtensionProjectEvent, type LaunchStatus, type ProjectView, type RoutineRun } from '@ruimte/contracts';
import type { SessionEvent, SessionSink } from '../wire.ts';
import { ExtensionProjectEvents } from './project-events.ts';
import { ExtensionRefusal } from './refusal.ts';

/* The events of a machine with two projects open, what `server/` was told of them and what the client `phone` was sent. */
function eventsOf({
    follows = [],
    refused = [],
    held = ['p1', 'p2'],
    broken = []
}: { follows?: ExtensionProjectEvent[]; refused?: string[]; held?: string[]; broken?: string[] } = {}) {
    const told: { name: string; payload: unknown }[] = [];
    // Those handed to one extension alone.
    const only: { name: string; extension: string }[] = [];
    const sent: unknown[] = [];
    const watched: string[] = [];
    let git: SessionSink = () => undefined;
    const events = new ExtensionProjectEvents({
        host: {
            follows: (name) => (follows as string[]).includes(name),
            forwardEvent: (name, payload, extension) => {
                told.push({ name, payload });

                if (extension !== undefined) {
                    only.push({ name, extension });
                }
            },
            calls: {
                requirePermission: async (_id: string, permission: string) => {
                    if (refused.includes(permission)) {
                        throw new ExtensionRefusal('permission-denied', permission);
                    }
                }
            } as never
        },
        projectOfNode: (nodeId) => (nodeId === 'elsewhere' ? null : 'p1'),
        folderOf: (projectId) => `/work/${projectId}`,
        openProjects: () => ['p1', 'p2'],
        holdersOf: (projectId) => (held.includes(projectId) ? ['phone'] : ['another']),
        git: () => ({
            subscribe: (_clientId: string, sink: SessionSink) => {
                git = sink;

                return () => undefined;
            },
            watch: async (_clientId: string, folder: string) => {
                if (broken.includes(folder)) {
                    throw new Error('Git did not answer');
                }

                watched.push(folder);

                return null as never;
            },
            unwatch: (_clientId: string, folder: string) => void watched.splice(watched.indexOf(folder), 1)
        })
    });

    events.subscribe('phone', (event) => void sent.push(event.payload));

    return { events, told, only, sent, refused, held, watched, git: (event: SessionEvent) => git(event) };
}

function chat(event: object, seq?: number): SessionEvent {
    return { event: 'chat.event', payload: { chatId: 'chat-1', ...(seq === undefined ? {} : { seq }), event } } as unknown as SessionEvent;
}

function info(status: string, activeTurnId: string | null): object {
    return { type: 'info', info: { status, activeTurnId, requests: [] } as unknown as ChatInfo };
}

function canvas(nodes: object[], name = 'Main'): ProjectView {
    return ProjectViewSchema.parse({ id: 'view-1', kind: 'canvas', name, nodes, texts: [], edges: [] });
}

const NOTE = { kind: 'note', id: 'note-1', title: 'Note', x: 0, y: 0, w: 200, h: 100, body: 'Secret plans' };
const PROJECT = { id: 'p1' };

describe('what an extension hears of a project', () => {
    test('is what changed in a chat and under which seq, never what was said, and nothing the log did not number', () => {
        const { events, told } = eventsOf();
        const message = { id: 'item-1', type: 'message', text: 'Secret plans' };

        events.chatEvent(chat({ type: 'item', item: message }, 4));
        events.chatEvent(chat({ type: 'delta', itemId: 'item-1', text: 'More' }, 5));
        events.chatEvent(chat({ type: 'item', item: message }));

        expect(told).toEqual([
            { name: 'chat.event', payload: { project: PROJECT, chat: { id: 'chat-1' }, seq: 4, change: 'item', item: 'item-1' } },
            { name: 'chat.event', payload: { project: PROJECT, chat: { id: 'chat-1' }, seq: 5, change: 'text', item: 'item-1' } }
        ]);
    });

    test('is the end of a turn once, and the status of an agent only when the word changes', () => {
        const { events, told } = eventsOf();

        events.chatEvent(chat(info('running', 'turn-1')));
        events.chatEvent(chat(info('running', 'turn-1')));
        events.chatEvent(chat(info('idle', null)));
        events.chatEvent(chat(info('idle', null)));

        expect(told).toEqual([
            { name: 'agent.status', payload: { project: PROJECT, node: { id: 'chat-1' }, status: 'running', activity: 'turn' } },
            { name: 'agent.status', payload: { project: PROJECT, node: { id: 'chat-1' }, status: 'idle', activity: null } },
            { name: 'chat.turnFinished', payload: { project: PROJECT, chat: { id: 'chat-1' }, turn: { id: 'turn-1' }, end: 'stopped' } }
        ]);
    });

    test('is an agent that stopped as the last of a chat that closed, once, and nothing of one that was never heard of', () => {
        const { events, told } = eventsOf();

        // One read back from disk, which works on nothing.
        events.chatEvent(chat(info('exited', null)));
        events.forget('chat-1');

        expect(told).toEqual([]);

        events.chatEvent(chat(info('running', 'turn-1')));
        events.forget('chat-1');
        events.forget('chat-1');

        expect(told.at(-1)).toEqual({ name: 'agent.status', payload: { project: PROJECT, node: { id: 'chat-1' }, status: 'stopped', activity: null } });
        expect(told).toHaveLength(2);
    });

    test('is the end of a terminal only to the extension that opened it', () => {
        const { events, only } = eventsOf();

        events.terminalExited({ extension: 'acme.tests', projectId: 'p1', nodeId: 'terminal-1', exitCode: 1 });

        expect(only).toEqual([{ name: 'terminal.exited', extension: 'acme.tests' }]);
    });

    test('is how a turn ended, as its own item says it before the chat goes idle', () => {
        const { events, told } = eventsOf();
        const states = ['done', 'aborted', 'error'];

        states.forEach((state, index) => {
            const id = `turn-${index}`;

            events.chatEvent(chat(info('running', id)));
            events.chatEvent(chat({ type: 'item', item: { id, kind: 'turn', state: 'running' } }));
            events.chatEvent(chat({ type: 'item', item: { id, kind: 'turn', state } }));
            events.chatEvent(chat(info('idle', null)));
        });

        expect(told.flatMap(({ name, payload }) => (name === 'chat.turnFinished' ? [payload] : []))).toEqual(
            ['done', 'stopped', 'failed'].map((end, index) => ({ project: PROJECT, chat: { id: 'chat-1' }, turn: { id: `turn-${index}` }, end }))
        );
    });

    test('is a launch by its id and state, without the session it runs in or where, and a routine only once it ended', () => {
        const { events, told } = eventsOf();

        events.launchStatus({
            projectId: 'p1',
            launchId: 'dev',
            sessionId: 'launch-1',
            state: 'exited',
            exitCode: 1,
            worktree: '/work/tree'
        } as unknown as LaunchStatus);
        events.routineEnded({ projectId: 'p1', routineId: 'nightly', runId: 'run-1', state: 'running' } as unknown as RoutineRun);
        events.routineEnded({ projectId: 'p1', routineId: 'nightly', runId: 'run-1', state: 'failed' } as unknown as RoutineRun);

        expect(told).toEqual([
            { name: 'launch.status', payload: { project: PROJECT, launch: { id: 'dev' }, state: 'exited', exitCode: 1 } },
            { name: 'routine.finished', payload: { project: PROJECT, routine: { id: 'nightly' }, runId: 'run-1', state: 'failed' } }
        ]);
    });

    test('is each node and view that came, changed or went, without the text of a note', () => {
        const { events, told } = eventsOf({ follows: ['node.added'] });

        events.viewsChanged('p1', [], [canvas([NOTE])]);
        events.viewsChanged('p1', [canvas([NOTE])], [canvas([{ ...NOTE, title: 'New' }], 'Renamed')]);
        events.viewsChanged('p1', [canvas([NOTE])], [canvas([NOTE])]);
        events.viewsChanged('p1', [canvas([NOTE])], []);

        expect(told.map(({ name }) => name)).toEqual(['view.added', 'node.added', 'view.changed', 'node.changed', 'node.removed', 'view.removed']);
        expect(JSON.stringify(told)).not.toContain('Secret plans');
    });

    test('is nothing of a chat that is in no project', () => {
        const { events, told } = eventsOf();

        events.chatEvent({
            event: 'chat.event',
            payload: { chatId: 'elsewhere', seq: 1, event: { type: 'item', item: { id: 'item-1' } } }
        } as unknown as SessionEvent);

        expect(told).toEqual([]);
    });
});

describe('a client that follows an event', () => {
    const watch = { id: 'acme.builds', projectId: 'p1', event: 'launch.status' } as const;
    const launch = (projectId: string) => ({ projectId, launchId: 'dev', state: 'running', exitCode: null }) as unknown as LaunchStatus;

    test('hears it of that project alone, until it stops', async () => {
        const { events, sent } = eventsOf();

        await events.watch('phone', watch);
        events.launchStatus(launch('p1'));
        events.launchStatus(launch('p2'));
        events.unwatch('phone', watch);
        events.launchStatus(launch('p1'));

        expect(sent).toEqual([
            { id: 'acme.builds', projectId: 'p1', name: 'launch.status', payload: { launch: { id: 'dev' }, state: 'running', exitCode: null } }
        ]);
    });

    test('hears it only while it has the project open, so a watch sent before that still counts', async () => {
        const { events, sent, held } = eventsOf({ held: [] });

        await events.watch('phone', watch);
        events.launchStatus(launch('p1'));

        expect(sent).toEqual([]);

        held.push('p1');
        events.launchStatus(launch('p1'));

        expect(sent).toHaveLength(1);
    });

    test('is refused without the permission, and hears no more once the extension lost it', async () => {
        const { events, sent, refused } = eventsOf();

        await events.watch('phone', watch);
        refused.push('launches.read');
        await events.extensionChanged('acme.builds');
        events.launchStatus(launch('p1'));

        expect(sent).toEqual([]);
        await expect(events.watch('phone', watch)).rejects.toMatchObject({ code: 'permission-denied' });
    });
});

describe('git.changed', () => {
    test('watches the repository of a project only while someone follows it there, and names paths in the project', async () => {
        const { events, sent, watched, git } = eventsOf();
        const watch = { id: 'acme.builds', projectId: 'p1', event: 'git.changed' } as const;
        const folder = resolve('/work/p1');
        const outside = resolve('/work/outside.ts');

        await events.watch('phone', watch);

        expect(watched).toEqual([folder]);

        git({ event: 'git.changed', payload: { cwd: folder, changedPaths: [join(folder, 'src', 'a.ts'), outside] } } as unknown as SessionEvent);

        expect(sent).toEqual([{ id: 'acme.builds', projectId: 'p1', name: 'git.changed', payload: { paths: ['src/a.ts'] } }]);

        events.unwatch('phone', watch);

        expect(watched).toEqual([]);
    });

    test('is tried again for a repository that could not be watched, the next time what is followed changes', async () => {
        const folder = resolve('/work/p1');
        const broken = [folder];
        const { events, watched } = eventsOf({ broken });

        await events.watch('phone', { id: 'acme.builds', projectId: 'p1', event: 'git.changed' });
        await new Promise((done) => setImmediate(done));

        expect(watched).toEqual([]);

        broken.pop();
        events.followGit();

        expect(watched).toEqual([folder]);
    });
});
