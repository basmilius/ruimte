import { z } from 'zod';
import { defineOutboxKind } from '../kind.ts';

const RunAfterSettleSchema = z.object({
    kind: z.literal('run-after-settle'),
    // The target is the chat that settled in `worktree`; `launchId` is the task its project ran after it then.
    payload: z.object({ turnId: z.string().min(1), launchId: z.string().min(1), worktree: z.string().min(1) })
});

export const runAfterSettleKind = defineOutboxKind(RunAfterSettleSchema, {
    parked: { text: (entry, title, reason) => `The machine could not run the launch task that follows the turn of ${title} (${entry.target}): ${reason}` }
});

const RunBeforeStartSchema = z.object({
    kind: z.literal('run-before-start'),
    // The target is the chat held until the task ended in `worktree`, which was made at `madeAt`.
    payload: z.object({ launchId: z.string().min(1), worktree: z.string().min(1), madeAt: z.number() })
});

/* In a lane of its own: the chat may be stopped, moved or deleted while its worktree is prepared, and that work never waits for this. */
export const runBeforeStartKind = defineOutboxKind(RunBeforeStartSchema, {
    lanes: (entry) => [`before-start:${entry.target}`],
    parked: { text: (entry, title, reason) => `The machine could not run the launch task that prepares the worktree of ${title} (${entry.target}): ${reason}` }
});
