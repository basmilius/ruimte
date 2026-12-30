import { TaskChangedEventSchema, TaskSchema } from '@adecore/agent-contracts/task';
import { z } from 'zod';

export * from '@adecore/agent-contracts/task';

export const TaskListPayloadSchema = z.object({ projectId: z.string().min(1) });

/*
 * An agent in no view of its project, and the node that opened it. A task names its parent as well, but an agent
 * started with only a prompt has none.
 */
export const OpenedAgentSchema = z.object({ projectId: z.string().min(1), nodeId: z.string().min(1), openedBy: z.string().min(1) });
export type OpenedAgent = z.infer<typeof OpenedAgentSchema>;

export const TaskListResultSchema = z.object({
    tasks: z.array(TaskSchema),
    // Absent from a machine that names a parent only in its tasks.
    agents: z.array(OpenedAgentSchema).optional()
});

/* An agent in no view was opened, or moved to another project along with the chat that opened it. */
export const AgentOpenedEventSchema = z.object({ agent: OpenedAgentSchema });

/*
 * The agents a node opened that are still live, and the ones those opened in turn: what stopping or
 * deleting it ends as well, counted before a person confirms.
 */
export const AgentChildrenPayloadSchema = z.object({ nodeId: z.string().min(1) });

export const AgentChildrenResultSchema = z.object({ nodeIds: z.array(z.string()) });

export const TASK_REQUEST_SCHEMAS = {
    'task.list': { payload: TaskListPayloadSchema, result: TaskListResultSchema },
    'agent.children': { payload: AgentChildrenPayloadSchema, result: AgentChildrenResultSchema }
} as const;

export const TASK_EVENT_SCHEMAS = {
    'task.changed': TaskChangedEventSchema,
    'agent.opened': AgentOpenedEventSchema
} as const;
