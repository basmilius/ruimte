import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';

/*
 * The headless browsers an agent starts for its own work (`browser_run`), as a person follows them in
 * the chat. Not the browser nodes of a canvas, which are `browser.ts`.
 */

/*
 * Where a page is: its browser starts (`starting`), it runs its steps
 * (`working`), it is through them (`idle`), or it stopped at one (`failed`). The browser of a `missing`
 * page is not on this machine, and this version cannot drive that of an `unsupported` one.
 */
export const BrowserRunPageStateSchema = z.enum(['starting', 'working', 'idle', 'failed', 'missing', 'unsupported']);
export type BrowserRunPageState = z.infer<typeof BrowserRunPageStateSchema>;

export const BrowserRunPageSchema = z.object({
    // As the agent names it: `chrome`, or `chrome@390x844` for a size of its own.
    id: z.string().min(1),
    // `chrome`, `firefox` or `webkit`; open, since a newer machine may drive another.
    browser: z.string().min(1),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
    state: BrowserRunPageStateSchema,
    // The address the call named did not load yet, so no step of it began; with `failed` it never did.
    loading: z.boolean().optional(),
    // How many steps of the call it is on are done, and how many that call has.
    done: z.number().int().min(0),
    total: z.number().int().min(0),
    // Why it stopped, as the code the agent reads; absent while nothing failed.
    code: z.string().optional()
});
export type BrowserRunPage = z.infer<typeof BrowserRunPageSchema>;

export const BrowserRunSessionSchema = z.object({
    sessionId: z.string().min(1),
    // The chat whose agent opened it.
    nodeId: z.string().min(1),
    // The host and path of the last address the agent went to, without its query; null before the first.
    address: z.string().nullable(),
    // A person paused it: a step that began ends, and the next one waits.
    paused: z.boolean(),
    // A call is being worked on; false between two calls.
    busy: z.boolean(),
    startedAt: z.number(),
    pages: z.array(BrowserRunPageSchema)
});
export type BrowserRunSession = z.infer<typeof BrowserRunSessionSchema>;

/* An agent below Full access wants to reach the first public address of a session. The answer covers that session. */
export const BrowserRunApprovalSchema = z.object({
    requestId: z.string().min(1),
    sessionId: z.string().min(1),
    // The chat the agent runs in, by the id of its node or view.
    nodeId: z.string().min(1),
    nodeTitle: z.string().nullable(),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    // The host the page was about to reach, with a port that is not the scheme's own.
    host: z.string().min(1),
    createdAt: z.number(),
    // When the card goes if nobody answers; every call of the agent in that session moves it on.
    expiresAt: z.number()
});
export type BrowserRunApproval = z.infer<typeof BrowserRunApprovalSchema>;

// Every open session and card of the machine at once, so a client that arrives late and one that missed a change agree.
export const BrowserRunStatusSchema = z.object({
    sessions: z.array(BrowserRunSessionSchema),
    approvals: z.array(BrowserRunApprovalSchema)
});
export type BrowserRunStatus = z.infer<typeof BrowserRunStatusSchema>;

export const BrowserRunControlActionSchema = z.enum(['pause', 'resume', 'stop']);
export type BrowserRunControlAction = z.infer<typeof BrowserRunControlActionSchema>;

export const BrowserRunControlPayloadSchema = z.object({
    sessionId: z.string().min(1),
    action: BrowserRunControlActionSchema
});

export const BrowserRunAnswerPayloadSchema = z.object({
    requestId: z.string().min(1),
    allow: z.boolean()
});

// False when the card was gone already: another client was first, or it expired.
export const BrowserRunAnswerResultSchema = z.object({ accepted: z.boolean() });

/* One page of a session as live pictures, for as long as the client watches. A client names each watch itself. */
export const BrowserRunWatchPayloadSchema = z.object({
    watchId: z.string().min(1).max(64),
    sessionId: z.string().min(1),
    page: z.string().min(1),
    // How many pixels wide the picture may be.
    width: z.number().int().min(1).max(4096)
});
export type BrowserRunWatchPayload = z.infer<typeof BrowserRunWatchPayloadSchema>;

export const BrowserRunUnwatchPayloadSchema = z.object({ watchId: z.string() });

/* The head of one JPEG of a watched page, which only travels in binary (`live-frame.ts`). */
export const BrowserRunFrameHeadSchema = z.object({
    watchId: z.string(),
    sequence: z.number().int().min(0),
    width: z.number().int().min(1),
    height: z.number().int().min(1)
});

export const BROWSER_RUN_REQUEST_SCHEMAS = {
    'browserRun.status': { payload: EmptySchema, result: BrowserRunStatusSchema },
    'browserRun.control': { payload: BrowserRunControlPayloadSchema, result: BrowserRunStatusSchema },
    'browserRun.answer': { payload: BrowserRunAnswerPayloadSchema, result: BrowserRunAnswerResultSchema },
    // Live `browserRun.frame` pictures until `browserRun.unwatch` or the channel closes. Nothing is captured while nobody watches.
    'browserRun.watch': { payload: BrowserRunWatchPayloadSchema, result: EmptySchema },
    'browserRun.unwatch': { payload: BrowserRunUnwatchPayloadSchema, result: EmptySchema }
} as const;

export const BROWSER_RUN_EVENT_SCHEMAS = {
    'browserRun.status': BrowserRunStatusSchema
} as const;
