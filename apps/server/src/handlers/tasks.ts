import type { TaskStore } from '@adecore/agents/coordination';
import type { Area } from '../area.ts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';
import type { MovedTaskStore } from '../projects/moved-tasks.ts';

interface TasksDeps {
    tasks: TaskStore;
    movedTasks: MovedTaskStore;
    hiddenAgents: HiddenAgentStore;
    children(nodeId: string): string[];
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
            dispatcher.register('task.list', ({ projectId }) => ({ tasks: movedTasks.ofProject(projectId), agents: hiddenAgents.openedIn(projectId) }));
            dispatcher.register('agent.children', ({ nodeId }) => ({ nodeIds: children(nodeId) }));
        }
    };
}
