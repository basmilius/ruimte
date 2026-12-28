import { describe, expect, test } from 'bun:test';
import { ManualClock } from '@adecore/agents/testing';
import type { ProjectSearchHit, ProjectSearchPayload, ProjectSearchResult } from '@ruimte/contracts';
import { agentChatSearch } from '../chat/agent-chat-search.ts';
import { sayAndSettle } from '../chat/lead-chat-test-helpers.ts';
import { chatThreadsOf } from '../chat/project-search.ts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import { bootTestDaemon, releasedProject, stopAll } from '../testing/test-daemon.ts';
import { HIDDEN_CHAT_KEEP_MS } from '../wiring/prune-hidden-chats.ts';
import { ProjectSearch, type SearchSource, type SourceSearch } from './project-search.ts';

function commit(hash: string, at: number): ProjectSearchHit {
    return { type: 'commit', cwd: '/repo', hash, shortHash: hash, chats: [], snippet: hash, matchStart: 0, matchLength: 1, at };
}

function setup(sources: Partial<Record<ProjectSearchPayload['kind'], SearchSource>> = {}) {
    const nothing: SearchSource = { find: () => ({ hits: [] }) };
    const timers: Array<{ run: () => void; cancelled: boolean }> = [];
    const search = new ProjectSearch({
        holds: async (clientId, projectId) => clientId === 'client' && projectId === 'p1',
        sources: { chats: nothing, agents: nothing, plans: nothing, output: nothing, commits: nothing, ...sources },
        timers: {
            set: (run) => {
                const timer = { run, cancelled: false };
                timers.push(timer);

                return () => {
                    timer.cancelled = true;
                };
            }
        }
    });

    return { search, timers };
}

const asked: ProjectSearchPayload = { projectId: 'p1', query: 'cache', searchId: 's1', kind: 'commits' };

describe('a search over a project', () => {
    test('puts the newest first and says when there was more than the limit', async () => {
        const { search } = setup({ commits: { find: () => ({ hits: [commit('a', 1), commit('b', 3), commit('c', 2)] }) } });

        expect(await search.search({ ...asked, limit: 2 }, 'client')).toEqual({
            hits: [commit('b', 3), commit('c', 2)],
            truncated: true,
            failed: [],
            cancelled: false
        });
    });

    test('a kind that waits holds up no other', async () => {
        const gate = Promise.withResolvers<{ hits: ProjectSearchHit[] }>();
        const { search } = setup({ chats: { find: () => gate.promise }, commits: { find: () => ({ hits: [commit('a', 1)] }) } });
        const slow = search.search({ ...asked, kind: 'chats' }, 'client');

        expect((await search.search(asked, 'client')).hits).toHaveLength(1);
        gate.resolve({ hits: [] });
        await slow;
    });

    test('a cancel stops every kind of the search, and none of another client with the same id', async () => {
        const gate = Promise.withResolvers<void>();
        const searches: SourceSearch[] = [];
        const source: SearchSource = {
            find: async (search) => {
                searches.push(search);
                await gate.promise;

                return { hits: [] };
            }
        };
        const { search } = setup({ chats: source, commits: source });
        const running = [search.search({ ...asked, kind: 'chats' }, 'client'), search.search(asked, 'client')];

        await Promise.resolve();
        await Promise.resolve();
        search.cancel('s1', 'other');
        expect(searches.map((one) => one.stopped())).toEqual([false, false]);
        search.cancel('s1', 'client');
        expect(searches.map((one) => one.stopped())).toEqual([true, true]);
        gate.resolve();
        expect((await Promise.all(running)).map((result) => result.cancelled)).toEqual([true, true]);
    });

    test('refuses a client that does not have the project open', async () => {
        const { search } = setup();

        await expect(search.search(asked, 'stranger')).rejects.toMatchObject({ code: 'not-open' });
        await expect(search.search({ ...asked, projectId: 'p2' }, 'client')).rejects.toMatchObject({ code: 'not-open' });
    });

    test('lets go of what the sources kept some time after the last search', async () => {
        let released = 0;
        const { search, timers } = setup({ chats: { find: () => ({ hits: [] }), release: () => (released += 1) } });

        await search.search(asked, 'client');
        await search.search(asked, 'client');
        expect(timers.map((timer) => timer.cancelled)).toEqual([true, false]);
        timers.at(-1)!.run();
        expect(released).toBe(1);
    });
});

test('a person finds what a hidden agent said and, once its chat is cleared, what it answered; an agent finds neither', async () => {
    const { root, home, folder, store, projectId } = await releasedProject('ruimte-project-search-', canvasContent([chatNode('chat-lead', 'Lead', 0)]));
    const clock = new ManualClock();
    let daemon = await bootTestDaemon({ home, store, clock, installed: ['claude'] });
    const search = async (kind: ProjectSearchPayload['kind'], query: string): Promise<ProjectSearchResult> => {
        const reply = await daemon.request('project.search', { projectId, kind, query, searchId: 's' });

        expect(reply).toMatchObject({ ok: true });

        return (reply as unknown as { result: ProjectSearchResult }).result;
    };

    try {
        await daemon.request('project.open', { folder });
        await store.hiddenAgents.put({
            projectId,
            openedBy: 'chat-lead',
            node: { id: 'agent-audit', kind: 'chat', title: 'Audit money math', x: 0, y: 0, w: 1, h: 1 }
        });
        await store.hiddenAgents.put({
            projectId,
            openedBy: 'routine:nightly',
            node: { id: 'run-1', kind: 'chat', title: 'Nightly', x: 0, y: 0, w: 1, h: 1 }
        });
        await daemon.chats.create({ chatId: 'agent-audit', provider: 'claude', cwd: folder });
        await sayAndSettle(daemon, 'agent-audit', 'three places round a refund');
        const task = await daemon.tasks.open(
            { projectId, parentId: 'chat-lead', childId: 'agent-audit', title: 'Audit money math', prompt: 'look' } as Parameters<typeof daemon.tasks.open>[0],
            clock.now()
        );
        await daemon.tasks.settle(task.id, 'done', { text: 'The **refund** is rounded twice', source: 'done', at: clock.now() }, clock.now());

        expect((await search('chats', 'refund')).hits).toEqual([]);
        expect((await search('agents', 'refund')).hits).toMatchObject([
            { type: 'message', chatId: 'agent-audit', snippet: 'echo: three places round a refund' },
            { type: 'message', chatId: 'agent-audit', title: 'Audit money math', openedBy: 'Lead', snippet: 'three places round a refund' }
        ]);
        // The agent's own search goes over what a person sees, so nothing here may reach it.
        const ofAgent = agentChatSearch({ read: (id) => store.read(id), locate: (id) => store.locate(id) }, chatThreadsOf(daemon.chats));
        expect((await ofAgent.find(projectId, 'refund', 'chat-lead')).found).toEqual([]);

        // A start clears the chat once its task settled long enough ago.
        await daemon.stop();
        clock.advance(HIDDEN_CHAT_KEEP_MS + 1);
        daemon = await bootTestDaemon({ home, store, clock, installed: ['claude'] });
        await daemon.request('project.open', { folder });

        expect(store.hiddenAgents.get('agent-audit')).toBeUndefined();
        expect((await search('agents', 'refund')).hits).toMatchObject([
            {
                type: 'result',
                taskId: task.id,
                title: 'Audit money math',
                openedBy: 'Lead',
                snippet: 'The refund is rounded twice',
                matchStart: 4,
                matchLength: 6
            }
        ]);

        await daemon.request('project.close', { projectId });
        expect(await daemon.request('project.search', { projectId, kind: 'agents', query: 'refund', searchId: 's' })).toMatchObject({
            ok: false,
            error: { code: 'not-open' }
        });
    } finally {
        await stopAll([daemon], store, root);
    }
});
