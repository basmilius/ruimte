import { z } from 'zod';

export const AgentUsagePayloadSchema = z.object({ nodeId: z.string().min(1) });
export type AgentUsagePayload = z.infer<typeof AgentUsagePayloadSchema>;

/* What an agent used since it began, its CLI's own sub-agents included and the agents it opened left out. */
export const AgentSpentSchema = z.object({
    tokens: z.number().int().nonnegative(),
    // At list prices; null when no model of it has a known price, which is unknown and not free.
    costUsd: z.number().nullable(),
    // Some of its calls have no known price, so `costUsd` is a lower bound.
    partial: z.boolean(),
    // A fork and the chat it came from hold the same messages, and nobody can say which of the two they count for.
    shared: z.boolean().optional(),
    models: z.array(z.string())
});
export type AgentSpent = z.infer<typeof AgentSpentSchema>;

export const AgentUsageRowSchema = z.object({
    nodeId: z.string().min(1),
    // The row above it; null for the node that was asked about.
    openedBy: z.string().min(1).nullable(),
    // Empty when nothing keeps a name of it.
    title: z.string(),
    startedAt: z.number().nullable(),
    // Null when it is unknown, as for an agent on another machine.
    spent: AgentSpentSchema.nullable()
});
export type AgentUsageRow = z.infer<typeof AgentUsageRowSchema>;

export const AgentUsageResultSchema = z.object({
    // When the machine read it, on its own clock, which its tasks are dated by too.
    at: z.number(),
    // The node itself first, then every agent under it, each below the one that opened it and in the order they were started.
    agents: z.array(AgentUsageRowSchema)
});
export type AgentUsageResult = z.infer<typeof AgentUsageResultSchema>;

/* A node and the agents it opened, chats that were cleaned up included, with what each used. */
export const AGENT_USAGE_REQUEST_SCHEMAS = {
    'agent.usage': { payload: AgentUsagePayloadSchema, result: AgentUsageResultSchema }
} as const;
