import { ChatIdSchema } from '@adecore/agent-contracts/chat';
import { z } from 'zod';
import { AgentKindSchema } from './agent.ts';

export const PROVENANCE_LIMITS = {
    promptExcerpt: 400,
    // What a run keeps of the lines it replaced, for a review to put back.
    beforeLines: 200,
    beforeBytes: 16 * 1024,
    // How many files one `provenance.files` asks about.
    files: 1000,
    // How many commits one `provenance.commits` asks about.
    commits: 500
} as const;

export const ProvenanceReviewStateSchema = z.enum(['pending', 'kept', 'undone']);
export type ProvenanceReviewState = z.infer<typeof ProvenanceReviewStateSchema>;

// `tool` is a write the CLI reported; `checkpoint` is a change only the turn's tree shows (a shell command, a formatter), so the author is a likelier guess than a fact.
export const ProvenanceViaSchema = z.enum(['tool', 'checkpoint']);

/*
 * The lines one turn of a chat wrote in a file, as the daemon records them. A run that a later edit cut
 * in two comes back as two entries with the same `id`, so a review of that id covers both pieces.
 */
export const ProvenanceRunSchema = z.object({
    id: z.string().min(1),
    chatId: ChatIdSchema,
    turnId: z.string().min(1),
    // The turn's place in its chat, from 1; absent when the daemon could not count it.
    turn: z.number().int().positive().optional(),
    provider: AgentKindSchema.optional(),
    // Epoch milliseconds.
    at: z.number(),
    promptExcerpt: z.string().max(PROVENANCE_LIMITS.promptExcerpt),
    // One-based and inclusive, in the text of the file the answer is for. A run that only removed lines has `end` one below `start`.
    start: z.number().int().positive(),
    end: z.number().int().nonnegative(),
    // The lines this run replaced or removed, bounded; absent when the daemon did not have them.
    before: z.array(z.string()).optional(),
    review: ProvenanceReviewStateSchema,
    via: ProvenanceViaSchema
});
export type ProvenanceRun = z.infer<typeof ProvenanceRunSchema>;

export const ProvenanceReadPayloadSchema = z.object({
    projectId: z.string().min(1),
    // Absolute on the machine, as every file request is.
    path: z.string().min(1)
});

export const ProvenanceReadResultSchema = z.object({
    // The file the runs are mapped onto, so a client holding another version asks again.
    mtime: z.number(),
    lines: z.number().int().nonnegative(),
    runs: z.array(ProvenanceRunSchema)
});
export type ProvenanceReadResult = z.infer<typeof ProvenanceReadResultSchema>;

export const ProvenanceReviewPayloadSchema = z.object({
    projectId: z.string().min(1),
    path: z.string().min(1),
    runIds: z.array(z.string().min(1)).min(1),
    state: ProvenanceReviewStateSchema
});

export const ProvenanceReviewResultSchema = z.object({
    // How many runs took the state.
    updated: z.number().int().nonnegative()
});

export const ProvenanceFilesPayloadSchema = z.object({
    projectId: z.string().min(1),
    // Absolute on the machine, inside the project folder: the files a list of changes shows.
    paths: z.array(z.string().min(1)).max(PROVENANCE_LIMITS.files)
});

// What one chat still has in a file: the turn that wrote last, how many of its changes there are and how many nobody looked at.
export const ProvenanceFileChatSchema = z.object({
    chatId: ChatIdSchema,
    turnId: z.string().min(1),
    turn: z.number().int().positive().optional(),
    provider: AgentKindSchema.optional(),
    changes: z.number().int().positive(),
    pending: z.number().int().nonnegative(),
    // `checkpoint` when the CLI reported none of its writes to the file, so that it wrote there is a guess.
    via: ProvenanceViaSchema
});
export type ProvenanceFileChat = z.infer<typeof ProvenanceFileChatSchema>;

export const ProvenanceFileSchema = z.object({
    path: z.string().min(1),
    chats: z.array(ProvenanceFileChatSchema).min(1)
});
export type ProvenanceFile = z.infer<typeof ProvenanceFileSchema>;

export const ProvenanceFilesResultSchema = z.object({
    // Only the files a chat has uncommitted lines in; the rest is a person's or nobody knows.
    files: z.array(ProvenanceFileSchema)
});
export type ProvenanceFilesResult = z.infer<typeof ProvenanceFilesResultSchema>;

export const ProvenanceCommitsPayloadSchema = z.object({
    // Any checkout of the repository, absolute on the machine.
    cwd: z.string().min(1),
    // Full hashes.
    hashes: z.array(z.string().regex(/^[0-9a-f]{40,64}$/)).max(PROVENANCE_LIMITS.commits)
});

export const ProvenanceCommitChatSchema = z.object({
    chatId: ChatIdSchema,
    // The chat's title now, or its last known one once it is deleted; empty for a chat without one.
    title: z.string(),
    provider: AgentKindSchema.optional(),
    // The turn the work came from; absent when only the chat is known, as for the worktree made for it.
    turnId: z.string().min(1).optional(),
    turn: z.number().int().positive().optional(),
    prompt: z.string().max(PROVENANCE_LIMITS.promptExcerpt).optional(),
    // False when the chat was at work as the commit was made, but nothing shows that it wrote what is in it.
    certain: z.boolean(),
    // The title of the chat that opened this one.
    openedBy: z.string().optional(),
    // Set for a chat this machine no longer has.
    deleted: z.boolean().optional()
});
export type ProvenanceCommitChat = z.infer<typeof ProvenanceCommitChatSchema>;

export const ProvenanceCommitSchema = z.object({
    hash: z.string().min(1),
    // The branch of the worktree the commit was merged from.
    mergedFrom: z.string().optional(),
    chats: z.array(ProvenanceCommitChatSchema).min(1)
});
export type ProvenanceCommit = z.infer<typeof ProvenanceCommitSchema>;

export const ProvenanceCommitsResultSchema = z.object({
    // Only the commits a chat is known for; the rest is a person's, or older than the register.
    commits: z.array(ProvenanceCommitSchema)
});
export type ProvenanceCommitsResult = z.infer<typeof ProvenanceCommitsResultSchema>;

// To every client that holds the project of a chat a commit was just noted for.
export const ProvenanceCommittedEventSchema = z.object({
    projectId: z.string().min(1),
    hashes: z.array(z.string().min(1))
});
export type ProvenanceCommittedEvent = z.infer<typeof ProvenanceCommittedEventSchema>;

// To every client that holds the project. `live` is set while the turn still runs.
export const ProvenanceChangedEventSchema = z.object({
    projectId: z.string().min(1),
    path: z.string().min(1),
    chatId: ChatIdSchema,
    turnId: z.string().min(1),
    live: z.boolean()
});
export type ProvenanceChangedEvent = z.infer<typeof ProvenanceChangedEventSchema>;

export const PROVENANCE_REQUEST_SCHEMAS = {
    'provenance.read': { payload: ProvenanceReadPayloadSchema, result: ProvenanceReadResultSchema },
    'provenance.files': { payload: ProvenanceFilesPayloadSchema, result: ProvenanceFilesResultSchema },
    'provenance.commits': { payload: ProvenanceCommitsPayloadSchema, result: ProvenanceCommitsResultSchema },
    'provenance.review': { payload: ProvenanceReviewPayloadSchema, result: ProvenanceReviewResultSchema }
} as const;

export const PROVENANCE_EVENT_SCHEMAS = {
    'provenance.changed': ProvenanceChangedEventSchema,
    'provenance.committed': ProvenanceCommittedEventSchema
} as const;
