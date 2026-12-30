import type { TaskStore } from '@adecore/agents/coordination';
import type { Area } from '../area.ts';
import type { MovedTaskStore } from '../projects/moved-tasks.ts';

interface TasksDeps {
    tasks: TaskStore;
    movedTasks: MovedTaskStore;
    children(nodeId: string): string[];
}

export function tasksArea({ tasks, movedTasks, children }: TasksDeps): Area {
    return {
        name: 'tasks',
        sources: [
            {
                subscribe: (clientId, sink) =>
                    tasks.subscribe(clientId, ({ event, payload }) => sink({ event, payload: { task: movedTasks.placed(payload.task) } }))
            },
            movedTasks
        ],
        handlers: (dispatcher) => {
            dispatcher.register('task.list', ({ projectId }) => ({ tasks: movedTasks.ofProject(projectId) }));
            dispatcher.register('agent.children', ({ nodeId }) => ({ nodeIds: children(nodeId) }));
        }
    };
}
