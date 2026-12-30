import type { TaskStore } from '@adecore/agents/coordination';
import type { Area, EventSource } from '../area.ts';
import { tasksOfProject, type HiddenAgentStore } from '../projects/hidden-agents.ts';

interface TasksDeps {
    tasks: TaskStore;
    hiddenAgents: Pick<HiddenAgentStore, 'get'>;
    /* The tasks a chat took along to another project (`wiring/chat-move.ts`). */
    movedTasks: EventSource;
    children(nodeId: string): string[];
}

export function tasksArea({ tasks, hiddenAgents, movedTasks, children }: TasksDeps): Area {
    return {
        name: 'tasks',
        sources: [tasks, movedTasks],
        handlers: (dispatcher) => {
            dispatcher.register('task.list', ({ projectId }) => ({ tasks: tasksOfProject(tasks.all(), projectId, hiddenAgents) }));
            dispatcher.register('agent.children', ({ nodeId }) => ({ nodeIds: children(nodeId) }));
        }
    };
}
