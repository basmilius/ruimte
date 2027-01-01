import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Task } from '@ruimte/contracts';
import { HandedTaskStore } from './handed-tasks.ts';

let home: string;

beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'ruimte-handed-tasks-'));
});

afterEach(() => rm(home, { recursive: true, force: true }));

async function storeWithTask(machine?: string): Promise<{ store: HandedTaskStore; id: string }> {
    const store = new HandedTaskStore(home);
    await store.load();
    const task = await store.open(
        { projectId: 'project', parentId: 'first', childId: 'child', title: 'Lexer', prompt: 'work', ...(machine === undefined ? {} : { machine }) },
        1
    );

    return { store, id: task.id };
}

const handOn = (store: HandedTaskStore, fromId: string, toId: string, id: string) => store.handOn({ fromId, toId, taskIds: [id], agentIds: [] });

test('a task handed on twice belongs to the last chat, also after a restart', async () => {
    const { store, id } = await storeWithTask();
    await store.settleHandOver(await handOn(store, 'first', 'second', id));
    await handOn(store, 'second', 'third', id);

    const again = new HandedTaskStore(home);
    await again.load();

    for (const tasks of [store, again]) {
        expect(tasks.ofParent('third').map((task) => task.id)).toEqual([id]);
        expect([...tasks.ofParent('first'), ...tasks.ofParent('second')]).toEqual([]);
        expect(['first', 'second', 'third'].map((chatId) => tasks.gaveBefore(chatId, id))).toEqual([true, true, false]);
        expect(tasks.unsettled().map((handOver) => handOver.toId)).toEqual(['third']);
    }
});

test('the result of an agent on another machine is owed to the chat that has the task now', async () => {
    const { store, id } = await storeWithTask('machine-b');
    const heard: Task[] = [];
    store.onChange((task) => heard.push(task));
    await handOn(store, 'first', 'second', id);
    const settled = await store.settle(id, 'done', { text: 'done', source: 'turn', at: 2 }, 2);

    expect(settled).toMatchObject({ parentId: 'second', machine: 'machine-b' });
    expect(store.pendingWake('second').map((task) => task.id)).toEqual([id]);
    expect(store.pendingWake('first')).toEqual([]);
    expect(heard.map((task) => task.parentId)).toEqual(['second', 'second']);
});

test('a hand-over is forgotten once its tasks are gone, and never before it is finished', async () => {
    const { store, id } = await storeWithTask();
    const handOver = await handOn(store, 'first', 'second', id);
    await store.settle(id, 'done', null, 2);
    await store.markWoken([id]);
    await store.prune('project', new Set(), 3);
    expect(store.get(id)).toBeUndefined();
    await store.pruneHandOvers();
    expect(store.unsettled()).toHaveLength(1);

    await store.settleHandOver(handOver);
    await store.pruneHandOvers();
    const again = new HandedTaskStore(home);
    await again.load();
    expect(again.gaveBefore('first', id)).toBe(false);
});
