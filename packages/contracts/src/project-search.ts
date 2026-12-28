import { ChatIdSchema } from '@adecore/agent-contracts/chat';
import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { PlanIdSchema, PlanItemIdSchema } from '@adecore/plan/protocol';
import { z } from 'zod';
import { ArtifactIdSchema, ArtifactKindSchema } from './artifact.ts';

const PROJECT_SEARCH_MAX_HITS = 500;

/* What a search over a project looks in, in the order a list shows it. */
export const PROJECT_SEARCH_KINDS = ['chats', 'agents', 'plans', 'output', 'commits'] as const;
export const ProjectSearchKindSchema = z.enum(PROJECT_SEARCH_KINDS);
export type ProjectSearchKind = z.infer<typeof ProjectSearchKindSchema>;

export const ProjectSearchPayloadSchema = z.object({
    projectId: z.string().min(1),
    query: z.string().min(1).max(256),
    // One kind per request, so a slow one never holds up the others.
    kind: ProjectSearchKindSchema,
    // Chosen by the client, and the same for every kind of one search, so a new query cancels them together.
    searchId: z.string().min(1).max(64),
    limit: z.number().int().min(1).max(PROJECT_SEARCH_MAX_HITS).optional()
});
export type ProjectSearchPayload = z.infer<typeof ProjectSearchPayloadSchema>;

const FoundTextSchema = z.object({
    // The text around the match; `matchLength` is 0 when what matched is not in it, such as the hash of a commit.
    snippet: z.string(),
    matchStart: z.number().int().nonnegative(),
    matchLength: z.number().int().nonnegative(),
    // Epoch ms.
    at: z.number()
});

export const ProjectSearchHitSchema = z.discriminatedUnion('type', [
    FoundTextSchema.extend({
        type: z.literal('message'),
        chatId: ChatIdSchema,
        itemId: z.string().min(1),
        title: z.string(),
        // The title of the chat that opened this one, for the chat of an agent that stands in no view.
        openedBy: z.string().optional()
    }),
    // What an agent answered whose chat this machine does not have, or no longer.
    FoundTextSchema.extend({
        type: z.literal('result'),
        taskId: z.string().min(1),
        title: z.string(),
        openedBy: z.string().optional()
    }),
    FoundTextSchema.extend({
        type: z.literal('plan'),
        chatId: ChatIdSchema,
        planId: PlanIdSchema,
        title: z.string(),
        // The step that matched; absent when the title did.
        stepId: PlanItemIdSchema.optional(),
        finished: z.number().int().nonnegative(),
        total: z.number().int().nonnegative(),
        chatTitle: z.string()
    }),
    FoundTextSchema.extend({
        type: z.literal('artifact'),
        artifactId: ArtifactIdSchema,
        title: z.string(),
        kind: ArtifactKindSchema,
        // The number of the newest version.
        version: z.number().int().positive(),
        // Absent when no chat of this machine made it.
        chatTitle: z.string().optional()
    }),
    FoundTextSchema.extend({
        type: z.literal('commit'),
        // The checkout the commit was found in, absolute on the machine.
        cwd: z.string().min(1),
        hash: z.string().min(1),
        shortHash: z.string().min(1),
        // The titles of the chats it came from, empty when nobody knows one.
        chats: z.array(z.string())
    })
]);
export type ProjectSearchHit = z.infer<typeof ProjectSearchHitSchema>;

export const ProjectSearchResultSchema = z.object({
    // Newest first.
    hits: z.array(ProjectSearchHitSchema),
    // Whether there is more than these hits.
    truncated: z.boolean(),
    // What could not be read, while the rest of the kind was.
    failed: z.array(z.object({ title: z.string(), reason: z.string() })),
    cancelled: z.boolean()
});
export type ProjectSearchResult = z.infer<typeof ProjectSearchResultSchema>;

export const ProjectSearchCancelPayloadSchema = z.object({ searchId: z.string().min(1).max(64) });

export const PROJECT_SEARCH_REQUEST_SCHEMAS = {
    'project.search': { payload: ProjectSearchPayloadSchema, result: ProjectSearchResultSchema },
    'project.searchCancel': { payload: ProjectSearchCancelPayloadSchema, result: EmptySchema }
} as const;
