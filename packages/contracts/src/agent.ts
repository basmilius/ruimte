import { AgentResumePayloadSchema, SessionStatusEventSchema } from '@adecore/agent-contracts/agent';
import { ChatStopSubagentPayloadSchema } from '@adecore/agent-contracts/chat';
import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';

export * from '@adecore/agent-contracts/agent';

/* With `childId`, the agent the person was asked about, the machine refuses once the task went to another one. */
export const SubagentStopPayloadSchema = ChatStopSubagentPayloadSchema.extend({ childId: z.string().min(1).optional() });
export type SubagentStopPayload = z.infer<typeof SubagentStopPayloadSchema>;

export const RUIMTE_AGENT_REQUEST_SCHEMAS = {
    'chat.stopSubagent': { payload: SubagentStopPayloadSchema, result: EmptySchema },
    'agent.resume': { payload: AgentResumePayloadSchema, result: EmptySchema }
} as const;

export const RUIMTE_AGENT_EVENT_SCHEMAS = {
    'session.status': SessionStatusEventSchema
} as const;
