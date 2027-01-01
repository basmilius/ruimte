import { beforeEach, expect, test } from 'bun:test';
import { TaskStore } from '@adecore/agents/coordination';
import { Dispatcher } from '../dispatcher.ts';
import { routineOpener } from '../opener.ts';
import { HiddenAgentStore } from '../projects/hidden-agents.ts';
import { MovedTaskStore } from '../projects/moved-tasks.ts';
import { tempHomes } from '../temp-home-test-helpers.ts';
import { tasksArea } from './tasks.ts';
import { askOnce } from './test-helpers.ts';

const newHome = tempHomes('ruimte-tasks-area-');

let tasks: TaskStore;
let hiddenAgents: HiddenAgentStore;
let dispatcher: Dispatcher;
let told: unknown[];

beforeEach(async () => {
    const home = await newHome();
    tasks = new TaskStore(home);
    hiddenAgents = new HiddenAgentStore(home);
    await hiddenAgents.load();
    dispatcher = new Dispatcher();
    told = [];
    const area = tasksArea({ tasks, movedTasks: new MovedTaskStore(home, tasks), hiddenAgents, children: () => [] });
    area.handlers?.(dispatcher);

    for (const source of area.sources ?? []) {
        source.subscribe('client', (event) => told.push(event));
    }
});

function hide(id: string, openedBy: string): Promise<void> {
    return hiddenAgents.put({ projectId: 'project', openedBy, node: { id, kind: 'chat', title: id, x: 0, y: 0, w: 1, h: 1 } });
}

async function agentsOf(projectId: string): Promise<unknown> {
    return await askOnce(dispatcher, { id: 'client' }, 'task.list', { projectId });
}

test('an agent in no view is told with the node that opened it, without a task and after it moved', async () => {
    const agent = { projectId: 'project', nodeId: 'helper', openedBy: 'lead' };
    await hide('helper', 'lead');
    expect(told).toEqual([{ event: 'agent.opened', payload: { agent } }]);
    expect(await agentsOf('project')).toMatchObject({ ok: true, result: { tasks: [], agents: [agent] } });

    await hiddenAgents.rehome([{ ...hiddenAgents.get('helper')!, projectId: 'other' }]);
    expect(told.at(-1)).toEqual({ event: 'agent.opened', payload: { agent: { ...agent, projectId: 'other' } } });
    expect(await agentsOf('project')).toMatchObject({ result: { agents: [] } });
});

test('a brief list leaves the texts of done tasks to task.read and keeps why one failed', async () => {
    const open = (childId: string) => tasks.open({ projectId: 'project', parentId: 'lead', childId, title: childId, prompt: 'Look.' }, 1);
    const [done, failed] = [await open('done'), await open('failed'), await open('busy')];
    const report = await tasks.settle(done.id, 'done', { text: 'A long report', source: 'done', at: 2 }, 2);
    await tasks.settle(failed.id, 'failed', { text: 'It crashed', source: 'exit', at: 2 }, 2);

    expect(await askOnce(dispatcher, { id: 'client' }, 'task.list', { projectId: 'project', brief: true })).toMatchObject({
        result: {
            tasks: [
                { status: 'done', prompt: '', result: null },
                { status: 'failed', prompt: 'Look.', result: { text: 'It crashed' } },
                { status: 'open', prompt: 'Look.' }
            ]
        }
    });
    expect(await agentsOf('project')).toMatchObject({ result: { tasks: [report, {}, {}] } });
    expect(await askOnce(dispatcher, { id: 'client' }, 'task.read', { taskId: done.id })).toMatchObject({ result: { task: report } });
    expect(await askOnce(dispatcher, { id: 'client' }, 'task.read', { taskId: 'gone' })).toMatchObject({ result: { task: null } });
});

test('the run of a routine has no node as its parent, so no client hears of one', async () => {
    await hide('run', routineOpener('nightly'));

    expect(told).toEqual([]);
    expect(await agentsOf('project')).toMatchObject({ result: { agents: [] } });
});
