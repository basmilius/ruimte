import type { TaskStore } from '@adecore/agents/coordination';
import type { Task } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';
import type { MovedTaskStore } from '../projects/moved-tasks.ts';

interface TasksDeps {
    tasks: TaskStore;
    movedTasks: MovedTaskStore;
    hiddenAgents: HiddenAgentStore;
    children(nodeId: string): string[];
}

/* A failed task keeps its result, since a row says why it failed. */
function briefly(task: Task): Task {
    return task.status === 'done' ? { ...task, prompt: '', result: null } : task;
}

export function tasksArea({ tasks, movedTasks, hiddenAgents, children }: TasksDeps): Area {
    return {
        name: 'tasks',
        sources: [
            {
                subscribe: (clientId, sink) =>
                    tasks.subscribe(clientId, ({ event, payload }) => sink({ event, payload: { task: movedTasks.placed(payload.task) } }))
            },
            movedTasks,
            hiddenAgents
        ],
        handlers: (dispatcher) => {
            dispatcher.register('task.list', ({ projectId, brief }) => {
                const listed = movedTasks.ofProject(projectId);

                return { tasks: brief ? listed.map(briefly) : listed, agents: hiddenAgents.openedIn(projectId) };
            });
            dispatcher.register('task.read', ({ taskId }) => {
                const task = tasks.get(taskId);

                return { task: task === undefined ? null : movedTasks.placed(task) };
            });
            dispatcher.register('agent.children', ({ nodeId }) => ({ nodeIds: children(nodeId) }));
        }
    };
}
