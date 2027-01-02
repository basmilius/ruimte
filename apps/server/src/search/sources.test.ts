import { beforeEach, describe, expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createPlan } from '@adecore/plan';
import type { ArtifactSummary, ChatItem, Plan, Task } from '@ruimte/contracts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { artifactSource } from './artifact-source.ts';
import { AgentSource, ChatSource } from './chat-sources.ts';
import { PlanSource } from './plan-source.ts';
import type { SourceSearch } from './project-search.ts';

const newHome = tempHomes('ruimte-search-');

let home: string;

beforeEach(async () => {
    home = await newHome();
});

function searching(query: string, stopped: () => boolean = () => false): SourceSearch {
    return { projectId: 'p1', query, limit: 200, stopped };
}

function said(id: string, text: string, createdAt = 1): ChatItem {
    return { id, kind: 'user', createdAt, turnId: null, text };
}

/* Chats on disk, each a file that only says which version it is. */
function chatsOnDisk(threads: Record<string, ChatItem[] | null>) {
    const read: string[] = [];

    return {
        read,
        touch: (chatId: string, version: string) => writeFile(join(home, chatId), version),
        deps: {
            chatsOf: () => Object.keys(threads).map((chatId) => ({ chatId, title: `About ${chatId}` })),
            loadedItems: () => null,
            readStored: async (chatId: string) => {
                read.push(chatId);

                return threads[chatId] ?? null;
            },
            filesOf: (chatId: string) => [join(home, chatId)]
        }
    };
}

describe('the chats', () => {
    test('are read from disk once while their files stay as they are', async () => {
        const { deps, read, touch } = chatsOnDisk({ a: [said('a1', 'the cache')], b: [said('b1', 'a cache miss')] });
        const source = new ChatSource(deps);

        await touch('a', 'one');
        await touch('b', 'one');
        await source.find(searching('cac'));
        expect((await source.find(searching('cache'))).hits).toHaveLength(2);
        expect(read).toEqual(['a', 'b']);

        await touch('b', 'longer');
        await source.find(searching('cache'));
        expect(read).toEqual(['a', 'b', 'b']);

        source.release();
        await source.find(searching('cache'));
        expect(read).toEqual(['a', 'b', 'b', 'a', 'b']);
    });

    test('that cannot be read are named while the others are still searched', async () => {
        const { deps } = chatsOnDisk({ broken: null, a: [said('a1', 'the cache')] });
        const { hits, failed } = await new ChatSource(deps).find(searching('cache'));

        expect(hits).toMatchObject([{ type: 'message', chatId: 'a', itemId: 'a1', title: 'About a' }]);
        expect(failed).toEqual([{ title: 'About broken', reason: expect.any(String) }]);
    });

    test('are no longer read once nobody waits for the search', async () => {
        const { deps, read } = chatsOnDisk({ a: [said('a1', 'the cache')], b: [said('b1', 'cache')] });

        await new ChatSource(deps).find(searching('cache', () => read.length > 0));
        expect(read).toEqual(['a']);
    });
});

describe('the results of agents', () => {
    function task(id: string, overrides: Partial<Task> = {}): Task {
        return {
            id,
            projectId: 'p1',
            parentId: 'lead',
            childId: `child-${id}`,
            title: 'Audit',
            prompt: 'look',
            status: 'done',
            result: { text: 'the cache is cold', source: 'done', at: 1 },
            createdAt: 1,
            settledAt: 2,
            wake: 'sent',
            ...overrides
        };
    }

    async function found(tasks: Task[], query: string) {
        const source = new AgentSource({
            ...chatsOnDisk({}).deps,
            tasksOf: () => tasks,
            searchable: (chatId) => chatId === 'child-here',
            titleOf: (nodeId) => (nodeId === 'lead' ? 'Lead' : null)
        });

        return (await source.find(searching(query))).hits;
    }

    test('are found when the chat they came from is not on this machine', async () => {
        const hits = await found([task('gone'), task('here'), task('away', { childId: 'child-here', machine: 'm2' }), task('open', { result: null })], 'cache');

        expect(hits.map((hit) => hit.type === 'result' && hit.taskId)).toEqual(['gone', 'away']);
        expect(hits[0]).toMatchObject({ openedBy: 'Lead', at: 2, snippet: 'the cache is cold' });
    });

    test('are found by the title of the task as well', async () => {
        expect(await found([task('gone')], 'audit')).toMatchObject([{ type: 'result', snippet: 'Audit' }]);
    });
});

describe('the plans', () => {
    function plan(id: string, title: string, steps: string[]): Plan {
        const created = createPlan(
            { meta: { title }, items: steps.map((step) => ({ type: 'step', title: step })) },
            {
                id,
                now: '2026-12-01T00:00:00.000Z',
                mintId: (
                    (next) => () =>
                        `${id}-${(next += 1)}`
                )(0)
            }
        );

        if (!created.ok) {
            throw new Error(JSON.stringify(created));
        }

        return created.plan;
    }

    test('are found by their title and by a step, one hit per plan, and read once while nothing changes', async () => {
        const plans = [plan('one', 'Move refunds', ['Count refunds', 'Ship it']), plan('two', 'Invoice', ['Look around', 'Show the refund'])];
        let reads = 0;
        const source = new PlanSource({
            chatsOf: () => [{ chatId: 'a', title: 'Alpha' }],
            plans: {
                pathOf: () => join(home, 'plans'),
                read: async () => {
                    reads += 1;

                    return plans;
                }
            }
        });

        await writeFile(join(home, 'plans'), 'one');
        await source.find(searching('ref'));

        const { hits } = await source.find(searching('refund'));

        expect(hits).toMatchObject([
            { type: 'plan', chatId: 'a', planId: 'one', title: 'Move refunds', snippet: 'Move refunds', total: 2, finished: 0, chatTitle: 'Alpha' },
            { type: 'plan', planId: 'two', title: 'Invoice', snippet: 'Show the refund', matchStart: 9 }
        ]);
        expect(hits[0]).not.toHaveProperty('stepId');
        expect(hits[1]).toHaveProperty('stepId');
        expect(reads).toBe(1);
    });

    test('that cannot be read are named with their chat', async () => {
        const source = new PlanSource({
            chatsOf: () => [{ chatId: 'a', title: 'Alpha' }],
            plans: { pathOf: () => join(home, 'plans'), read: () => Promise.reject(new Error('corrupt')) }
        });

        expect(await source.find(searching('x'))).toEqual({ hits: [], failed: [{ title: 'Alpha', reason: expect.any(String) }] });
    });
});

test('Output is found by its title and its kind, in this project alone', async () => {
    const artifact = (artifactId: string, title: string, kind: string): ArtifactSummary =>
        ({ artifactId, title, kind, latest: { number: 4, createdAt: 9, provenance: { chatId: 'a' } } }) as unknown as ArtifactSummary;
    const asked: unknown[] = [];
    const source = artifactSource({
        artifacts: {
            list: async (filter) => {
                asked.push(filter);

                return [artifact('one', 'Refund flow', 'report'), artifact('two', 'Logo', 'image')];
            }
        },
        titleOf: () => 'Alpha'
    });

    expect((await source.find(searching('refund'))).hits).toMatchObject([
        { type: 'artifact', artifactId: 'one', version: 4, chatTitle: 'Alpha', matchLength: 6, at: 9 }
    ]);
    expect((await source.find(searching('IMAGE'))).hits).toMatchObject([{ artifactId: 'two', snippet: 'Logo', matchLength: 0 }]);
    expect(asked).toEqual([{ projectId: 'p1' }, { projectId: 'p1' }]);
});
