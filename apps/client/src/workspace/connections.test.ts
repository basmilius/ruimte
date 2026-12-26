import { afterEach, beforeEach, describe, expect, jest, spyOn, test, type Mock } from 'bun:test';
import { useChats } from '@adecore/agents-react/state';
import type { AgentInfo, ProjectSummary, RequestMap, RequestType } from '@ruimte/contracts';
import { ProjectClient } from '@/clients/project/project-client';
import { switchRun, type SwitchDeps } from '@/project/open';
import { ProjectSwitch } from '@/project/project-switch';
import { chatWorking, sessionWorking } from '@/state/agent-work';
import { LOCAL_ENDPOINT_ID, useEndpoints, type Endpoint } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useProject } from '@/state/project';
import { useSessions } from '@/state/sessions';
import { defaultWorkspaceStores } from '@/state/workspace';
import { machineTransport, pool } from '@/transport/index';
import { noteDaemonIdentity } from '@/workspace/identity';
import { useWindow, windowWorkspace } from '@/workspace/window';
import { dropMachine, enterWorkspace, leaveWorkspace, machineFor, showStart, startConnections, workspaceIsLive } from './connections';

// Past the pool's idle countdown, which is what closes a socket nobody holds.
const PAST_IDLE_MS = 31_000;

const other: Endpoint = {
    id: 'workspace-machine',
    label: 'Another machine',
    // Nothing listens on port 1, so every attempt fails at once and nothing leaves this process.
    httpBaseUrl: 'http://127.0.0.1:1',
    wsBaseUrl: 'ws://127.0.0.1:1',
    reachability: 'lan',
    daemonId: null,
    daemonPublicKey: null
};

const agent: AgentInfo = { kind: 'claude', agentSessionId: 'abc', transcriptPath: null, status: 'running', live: true, updatedAt: 1 };

const project: ProjectSummary = {
    projectId: 'project-1',
    name: 'Atlas',
    color: '#000',
    folder: '/work/atlas',
    lastOpenedAt: 0,
    closedAt: null,
    available: true,
    icon: { kind: 'initial', value: 'A' },
    nameSource: 'chosen'
};

/* What a daemon answers a workspace with, so a project opens without a socket; `refuse` makes the open fail. */
function answer(refuse: { open: boolean }) {
    return (type: RequestType): Promise<RequestMap[RequestType]['result']> => {
        if (type === 'project.open') {
            return refuse.open
                ? Promise.reject(new Error('That project is gone'))
                : Promise.resolve({
                      summary: project,
                      document: { version: 3, rev: 1, name: project.name, color: project.color, views: [] },
                      local: { activeViewId: null, views: {} }
                  } as unknown as RequestMap[RequestType]['result']);
        }
        if (type === 'project.list') {
            return Promise.resolve({ projects: [project] } as RequestMap[RequestType]['result']);
        }
        if (type === 'session.list') {
            return Promise.resolve({
                sessions: [{ sessionId: 'terminal-1', cwd: '/', pid: 1, cols: 80, rows: 24, createdAt: 0, attached: 0, exited: false, agent }]
            } as RequestMap[RequestType]['result']);
        }
        if (type === 'chat.list') {
            return Promise.resolve({ chats: [{ chatId: 'chat-1', provider: 'claude', status: 'running' }] } as unknown as RequestMap[RequestType]['result']);
        }
        return Promise.resolve({} as RequestMap[RequestType]['result']);
    };
}

function countLive<T extends object, K extends keyof T>(target: T, method: K) {
    let live = 0;
    let taken = 0;
    let releases = 0;
    const original = (target[method] as (...args: unknown[]) => () => void).bind(target);
    const spy = spyOn(target, method).mockImplementation(((...args: unknown[]) => {
        const off = original(...args);
        live += 1;
        taken += 1;
        let released = false;
        return () => {
            releases += 1;
            if (!released) {
                released = true;
                live -= 1;
            }
            off();
        };
    }) as never);
    return { live: () => live, calls: () => ({ taken, releases }), restore: () => spy.mockRestore() };
}

describe('a workspace and the link of its machine', () => {
    const refuse = { open: false };
    let restoreRequest: () => void;

    beforeEach(() => {
        jest.useFakeTimers();
        refuse.open = false;
        useEndpoints.getState().add(other);
        const request = spyOn(machineTransport(other.id), 'request').mockImplementation(answer(refuse) as never);
        restoreRequest = () => request.mockRestore();
    });

    afterEach(() => {
        showStart();
        restoreRequest();
        // The session and chat clients the workspace built stay registered until the machine is dropped, and would outlive this file.
        dropMachine(other.id);
        pool.drop(other.id);
        useEndpoints.getState().setActive(LOCAL_ENDPOINT_ID);
        useEndpoints.getState().remove(other.id);
        jest.useRealTimers();
    });

    test('a project keeps its machine connected until a workspace on another machine replaces it', async () => {
        await enterWorkspace(other.id, { projectId: project.projectId });
        expect(windowWorkspace()?.connection.endpointId).toBe(other.id);
        expect(useProject.getState().current?.projectId).toBe(project.projectId);
        expect(useEndpoints.getState().activeId).toBe(other.id);
        const link = pool.peek(other.id);
        expect(link).not.toBeNull();

        jest.advanceTimersByTime(PAST_IDLE_MS);
        expect(pool.peek(other.id)).toBe(link);

        const next = { ...other, id: 'workspace-next' };
        useEndpoints.getState().add(next);
        const request = spyOn(machineTransport(next.id), 'request').mockImplementation(answer(refuse) as never);
        try {
            await enterWorkspace(next.id, { projectId: project.projectId });
            expect(windowWorkspace()?.connection.endpointId).toBe(next.id);
            expect(useProject.getState().currentEndpointId).toBe(next.id);
            const nextLink = pool.peek(next.id);
            expect(nextLink).not.toBeNull();
            expect(nextLink).not.toBe(link);
            jest.advanceTimersByTime(29_999);
            expect(pool.peek(other.id)).toBe(link);
            jest.advanceTimersByTime(1);
            expect(pool.peek(other.id)).toBeNull();
            expect(pool.peek(next.id)).toBe(nextLink);
        } finally {
            showStart();
            request.mockRestore();
            dropMachine(next.id);
            pool.drop(next.id);
            useEndpoints.getState().remove(next.id);
        }
    });

    test('a workspace whose machine learns its identity keeps and releases the original hold once', async () => {
        const stop = startConnections();
        const holds = countLive(pool, 'hold');
        const renamedId = 'workspace-daemon';
        try {
            await enterWorkspace(other.id, { projectId: project.projectId });
            const before = windowWorkspace()!.connection;
            const link = pool.peek(other.id);
            expect(link).not.toBeNull();
            expect(holds.calls()).toEqual({ taken: 1, releases: 0 });

            expect(
                noteDaemonIdentity(other.id, {
                    id: renamedId,
                    label: other.label,
                    platform: 'linux',
                    version: '0.0.0',
                    reachability: 'lan',
                    authenticated: true
                })
            ).toBe(renamedId);
            const renamed = windowWorkspace()!.connection;
            expect(renamed).not.toBe(before);
            expect(renamed.endpointId).toBe(renamedId);
            expect(renamed.transport).toBe(before.transport);
            expect(renamed.projects).toBe(before.projects);
            expect(pool.peek(other.id)).toBeNull();
            expect(pool.peek(renamedId)).toBe(link);
            jest.advanceTimersByTime(PAST_IDLE_MS);
            expect(pool.peek(renamedId)).toBe(link);
            expect(holds.calls()).toEqual({ taken: 1, releases: 0 });

            showStart();
            showStart();
            expect(useWindow.getState().content.kind).toBe('start');
            expect(useProject.getState().current).toBeNull();
            expect(holds.calls()).toEqual({ taken: 1, releases: 1 });
            jest.advanceTimersByTime(29_999);
            expect(pool.peek(renamedId)).toBe(link);
            jest.advanceTimersByTime(1);
            expect(pool.peek(renamedId)).toBeNull();
        } finally {
            showStart();
            holds.restore();
            stop();
            dropMachine(renamedId);
            pool.drop(renamedId);
            useEndpoints.getState().remove(renamedId);
        }
    });

    test('a project that does not open leaves the window as it was and holds nothing', async () => {
        refuse.open = true;
        await expect(enterWorkspace(other.id, { projectId: project.projectId })).rejects.toThrow('That project is gone');
        expect(useWindow.getState().content.kind).toBe('start');
        jest.advanceTimersByTime(PAST_IDLE_MS);
        expect(pool.peek(other.id)).toBeNull();
    });

    test('a workspace that is left keeps the window until the next one is in, but no longer listens', async () => {
        // The sessions and the threads of the machine listen for as long as the machine is known, which is not the workspace's business.
        machineFor(other.id);
        const events = countLive(machineTransport(other.id), 'on');
        try {
            await enterWorkspace(other.id, { projectId: project.projectId });
            const shown = windowWorkspace();
            expect(events.live()).toBeGreaterThan(0);
            expect(workspaceIsLive()).toBe(true);

            await leaveWorkspace();
            expect(windowWorkspace()).toBe(shown);
            expect(workspaceIsLive()).toBe(false);
            expect(events.live()).toBe(0);
            expect(useProject.getState().switching).toBe(true);
        } finally {
            events.restore();
        }
    });

    test('a project opened again shows the agents at work in it before any of their views is on screen', async () => {
        const working = (): boolean[] => [
            sessionWorking(useSessions.getState().byKey[endpointKey(other.id, 'terminal-1')]),
            chatWorking(useChats.getState().statusByKey[endpointKey(other.id, 'chat-1')])
        ];
        await enterWorkspace(other.id, { projectId: project.projectId });
        // What the machine's clients ask a fresh socket for, which the socket of this test never is.
        await Promise.all([machineFor(other.id)!.sessions.loadStatuses(), machineFor(other.id)!.chats.loadStatuses()]);
        expect(working()).toEqual([true, true]);

        await leaveWorkspace();
        expect(working()).toEqual([false, false]);
        await enterWorkspace(other.id, { projectId: project.projectId });
        await Promise.resolve();
        expect(working()).toEqual([true, true]);
    });

    test('a project opened on rows nothing took away asks for no list, since the clients asked the socket themselves', async () => {
        const request = machineTransport(other.id).request as unknown as Mock<(type: RequestType) => Promise<unknown>>;
        const lists = (): number => request.mock.calls.filter(([type]) => type === 'session.list' || type === 'chat.list').length;
        machineFor(other.id);
        const before = lists();
        await enterWorkspace(other.id, { projectId: project.projectId });
        expect(lists()).toBe(before);

        showStart();
        await enterWorkspace(other.id, { projectId: project.projectId });
        expect(lists()).toBe(before + 2);
    });

    describe('a second pick while the first is still opening', () => {
        /* Two picks through the switch, on a machine that opens a project only once the test says so. */
        const race = () => {
            const opens = new Map<string, Array<() => void>>();
            const failures = new Map<string, () => void>();
            const released: string[] = [];
            const fallback = answer(refuse);
            (machineTransport(other.id).request as unknown as Mock<(type: RequestType, payload: unknown) => Promise<unknown>>).mockImplementation(
                (type, payload) => {
                    const projectId = (payload as { projectId?: string }).projectId ?? '';
                    if (type === 'project.release') {
                        released.push(projectId);
                    }
                    if (type !== 'project.open' || projectId === project.projectId) {
                        return fallback(type);
                    }
                    const result = {
                        summary: { ...project, projectId },
                        document: { version: 3, rev: 1, name: projectId, color: '#000', views: [] },
                        local: { activeViewId: null, views: {} }
                    };
                    return new Promise((resolve, reject) => {
                        opens.set(projectId, [...(opens.get(projectId) ?? []), () => resolve(result)]);
                        failures.set(projectId, () => reject(new Error('That project is gone')));
                    });
                }
            );
            const deps: SwitchDeps = {
                ensure: async (endpointId) => endpointId,
                current: () => {
                    const { current, currentEndpointId } = useProject.getState();
                    return windowWorkspace() && current && currentEndpointId ? { endpointId: currentEndpointId, projectId: current.projectId } : null;
                },
                live: workspaceIsLive,
                leave: leaveWorkspace,
                enter: enterWorkspace,
                toStart: showStart,
                claim: async () => true
            };
            const projectSwitch = new ProjectSwitch({ schedule: () => () => undefined });
            const pick = (projectId: string) =>
                projectSwitch.start({ endpointId: other.id, summary: null, folder: null, name: null }, () =>
                    switchRun({ kind: 'project', endpointId: other.id, projectId }, deps)
                );
            const settle = async (): Promise<void> => {
                for (let i = 0; i < 50; i += 1) {
                    await Promise.resolve();
                }
            };
            // The open asked for first answers first.
            return {
                pick,
                settle,
                released,
                open: (projectId: string) => opens.get(projectId)?.shift()?.(),
                fail: (projectId: string) => failures.get(projectId)?.()
            };
        };

        test('the first coming in first leaves one workspace behind, the later one', async () => {
            const { pick, settle, released, open } = race();
            const clientsDisposed = spyOn(ProjectClient.prototype, 'dispose');
            const documents = countLive(defaultWorkspaceStores.document, 'subscribe');
            try {
                await enterWorkspace(other.id, { projectId: project.projectId });
                const oneOpen = documents.live();
                void pick('project-a');
                await settle();
                const toB = pick('project-b');
                await settle();
                open('project-a');
                await settle();
                expect(useProject.getState().current?.projectId).toBe('project-a');
                const overtaken = windowWorkspace()?.connection.projects;
                open('project-b');
                expect(await toB).toBe('done');

                expect(useProject.getState().current?.projectId).toBe('project-b');
                expect(clientsDisposed.mock.contexts.filter((client) => client === overtaken)).toHaveLength(1);
                expect(documents.live()).toBe(oneOpen);
                expect(released).toContain('project-a');
            } finally {
                documents.restore();
                clientsDisposed.mockRestore();
            }
        });

        test('the first coming in last never shows, and leaves the rows of the machine alone', async () => {
            const { pick, settle, released, open } = race();
            const documents = countLive(defaultWorkspaceStores.document, 'subscribe');
            try {
                await enterWorkspace(other.id, { projectId: project.projectId });
                const oneOpen = documents.live();
                const toA = pick('project-a');
                await settle();
                const toB = pick('project-b');
                await settle();
                open('project-b');
                expect(await toB).toBe('done');
                const shown = windowWorkspace();
                // A terminal of the project on screen, which the list the machine answers with does not name.
                useSessions.getState().setAttached(endpointKey(other.id, 'terminal-9'), true);

                open('project-a');
                expect(await toA).toBe('replaced');
                expect(windowWorkspace()).toBe(shown);
                expect(useProject.getState().current?.projectId).toBe('project-b');
                expect(documents.live()).toBe(oneOpen);
                expect(released).toContain('project-a');
                expect(useSessions.getState().byKey[endpointKey(other.id, 'terminal-9')]?.attached).toBe(true);
            } finally {
                documents.restore();
            }
        });

        test('the later one failing leaves the rows of the one on screen alone', async () => {
            const { settle, open, fail } = race();
            const toA = enterWorkspace(other.id, { projectId: 'project-a' });
            const toB = enterWorkspace(other.id, { projectId: 'project-b' });
            await settle();
            open('project-a');
            await toA;
            useSessions.getState().setAttached(endpointKey(other.id, 'terminal-9'), true);
            fail('project-b');

            await expect(toB).rejects.toThrow('That project is gone');
            expect(useProject.getState().current?.projectId).toBe('project-a');
            expect(workspaceIsLive()).toBe(true);
            expect(useSessions.getState().byKey[endpointKey(other.id, 'terminal-9')]?.attached).toBe(true);
        });

        test('the same project picked twice stays held on the machine', async () => {
            const { pick, settle, released, open } = race();
            await enterWorkspace(other.id, { projectId: project.projectId });
            void pick('project-a');
            await settle();
            const again = pick('project-a');
            await settle();
            open('project-a');
            await settle();
            open('project-a');
            expect(await again).toBe('done');
            expect(released).not.toContain('project-a');
        });
    });

    test('opening and closing twenty times leaves no listener and no hold behind', async () => {
        machineFor(other.id);
        const target = machineTransport(other.id);
        const events = countLive(target, 'on');
        const statuses = countLive(target, 'subscribeStatus');
        const holds = countLive(pool, 'hold');
        const documents = countLive(defaultWorkspaceStores.document, 'subscribe');
        const projects = countLive(defaultWorkspaceStores.project, 'subscribe');
        const canvases = countLive(defaultWorkspaceStores.canvases, 'subscribe');
        const counts = (): number[] => [events.live(), statuses.live(), holds.live(), documents.live(), projects.live(), canvases.live()];
        try {
            const before = counts();
            await enterWorkspace(other.id, { projectId: project.projectId });
            const open = counts();
            expect(open.every((count, at) => count > before[at]!)).toBe(true);
            expect(holds.calls()).toEqual({ taken: 1, releases: 0 });
            for (let i = 0; i < 20; i += 1) {
                showStart();
                showStart();
                await enterWorkspace(other.id, { projectId: project.projectId });
            }
            expect(counts()).toEqual(open);
            expect(holds.calls()).toEqual({ taken: 21, releases: 20 });
            showStart();
            showStart();
            expect(counts()).toEqual(before);
            expect(holds.calls()).toEqual({ taken: 21, releases: 21 });
        } finally {
            for (const counter of [events, statuses, holds, documents, projects, canvases]) {
                counter.restore();
            }
        }
    });
});
