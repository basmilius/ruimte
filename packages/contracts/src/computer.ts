import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';

/* The release and the dev build of the desktop app (`apps/desktop/electron-builder.yml`, `apps/desktop/scripts/mac-dev-app.ts`). */
export const RUIMTE_BUNDLE_IDS: ReadonlySet<string> = new Set(['app.ruimte.desktop', 'app.ruimte.desktop.dev']);

/* Who has the Mac while a session runs: the agent, or the person, who paused it or took over with their own hand. */
export const ComputerSessionModeSchema = z.enum(['running', 'paused', 'takenOver']);
export type ComputerSessionMode = z.infer<typeof ComputerSessionModeSchema>;

/*
 * Whether agents on this machine may operate its apps, and what stands in the way. Off by default:
 * a person turns it on per machine, and nothing launches the helper app until then.
 */
export const ComputerUseStatusSchema = z.object({
    enabled: z.boolean(),
    // Whether this machine has the helper app at all: only a macOS daemon that ships beside it or runs from a checkout that built it.
    present: z.boolean(),
    running: z.boolean(),
    // What the helper reported the last time it was asked; null until a running helper answered.
    accessibility: z.boolean().nullable(),
    screenRecording: z.boolean().nullable(),
    // Why the helper could not be asked, in words; absent when nothing went wrong.
    problem: z.string().optional(),
    // The helper's session as the machine last heard of it: null while none runs.
    session: z
        .object({
            mode: ComputerSessionModeSchema,
            // The chat or terminal whose agent drives it; null when none on this machine does.
            nodeId: z.string().nullable()
        })
        .nullable()
        .optional(),
    // The chats and terminals whose agents wait for the Mac while another holds it, first in line first; absent when none does.
    waiting: z.array(z.string()).optional()
});
export type ComputerUseStatus = z.infer<typeof ComputerUseStatusSchema>;

export const ComputerUseSetEnabledPayloadSchema = z.object({
    enabled: z.boolean(),
    // The interface language of the client that turned it on, which the helper's pill then speaks.
    language: z.string().min(2).max(16).optional()
});

// The interface language of a client changed; the machine's overlay speaks it from then on, while computer use is on.
export const ComputerSetLanguagePayloadSchema = z.object({
    language: z.string().min(2).max(16)
});

/* The two macOS grants the helper needs; a person gives each in System Settings, on the Mac itself. */
export const ComputerGrantSchema = z.enum(['accessibility', 'screenRecording']);
export type ComputerGrant = z.infer<typeof ComputerGrantSchema>;

// Has the helper ask macOS for one grant, which is what lists it in that pane of System Settings.
export const ComputerRequestGrantPayloadSchema = z.object({
    grant: ComputerGrantSchema
});

export const ComputerRequestGrantResultSchema = ComputerUseStatusSchema.extend({
    // macOS showed its own dialog, whose button opens the pane; absent from a machine that never says.
    prompted: z.boolean().optional()
});
export type ComputerRequestGrantResult = z.infer<typeof ComputerRequestGrantResultSchema>;

/* The items of the helper's menu bar item, pressed by a person on the node whose agent holds the Mac. */
export const ComputerControlActionSchema = z.enum(['pause', 'resume', 'stop']);
export type ComputerControlAction = z.infer<typeof ComputerControlActionSchema>;

export const ComputerControlPayloadSchema = z.object({
    action: ComputerControlActionSchema
});

/*
 * An agent wants to operate an app it has not been let into. One card per agent and app, whatever
 * it asked first; the answer covers everything that agent does in that app.
 */
export const ComputerApprovalSchema = z.object({
    requestId: z.string().min(1),
    // The chat or terminal the agent runs in, by the id of its node or view.
    nodeId: z.string().min(1),
    surface: z.enum(['chat', 'terminal']),
    nodeTitle: z.string().nullable(),
    projectId: z.string().nullable(),
    projectName: z.string().nullable(),
    app: z.object({ name: z.string(), bundleId: z.string().min(1) }),
    // The verb the agent ran first, such as `state` or `click`.
    command: z.string().min(1),
    createdAt: z.number(),
    // When the card goes if nobody answers; every call of the agent in that app moves it on.
    expiresAt: z.number()
});
export type ComputerApproval = z.infer<typeof ComputerApprovalSchema>;

// Every card of the machine at once, so a client that arrives late and one that missed a settle agree.
export const ComputerApprovalsSchema = z.object({
    approvals: z.array(ComputerApprovalSchema)
});
export type ComputerApprovals = z.infer<typeof ComputerApprovalsSchema>;

/* `once` holds until the agent's turn ends, or the person stops it; `always` holds on this machine until a person takes it back (`computer.revoke`). */
export const ComputerApprovalChoiceSchema = z.enum(['once', 'always', 'deny']);
export type ComputerApprovalChoice = z.infer<typeof ComputerApprovalChoiceSchema>;

export const ComputerAnswerPayloadSchema = z.object({
    requestId: z.string().min(1),
    choice: ComputerApprovalChoiceSchema
});

// False when the card was gone already: another client was first, or it expired.
export const ComputerAnswerResultSchema = z.object({
    accepted: z.boolean()
});

/* An app as a person let it in, or as the machine first saw it running shells, and when. */
export const ComputerAppEntrySchema = z.object({
    name: z.string(),
    bundleId: z.string().min(1),
    at: z.number()
});
export type ComputerAppEntry = z.infer<typeof ComputerAppEntrySchema>;

/* An app one agent may operate until its turn ends, named after the card that let it in. */
export const ComputerThisTimeGrantSchema = ComputerAppEntrySchema.extend({
    nodeId: z.string().min(1),
    nodeTitle: z.string().nullable(),
    projectName: z.string().nullable()
});
export type ComputerThisTimeGrant = z.infer<typeof ComputerThisTimeGrantSchema>;

/*
 * What stands on this machine until a person takes it back: the apps every agent may operate without
 * asking, the apps refused as terminals whatever was granted, and what agents hold for this time.
 * Oldest first. Sent whole to every client whenever one of the three changes.
 */
export const ComputerAppGrantsSchema = z.object({
    always: z.array(ComputerAppEntrySchema),
    terminals: z.array(ComputerAppEntrySchema),
    thisTime: z.array(ComputerThisTimeGrantSchema)
});
export type ComputerAppGrants = z.infer<typeof ComputerAppGrantsSchema>;

/* `terminal` forgets the app was seen running shells; one that runs a shell again is remembered again. */
export const ComputerRevokeKindSchema = z.enum(['always', 'terminal', 'thisTime']);
export type ComputerRevokeKind = z.infer<typeof ComputerRevokeKindSchema>;

export const ComputerRevokePayloadSchema = z.object({
    bundleId: z.string().min(1),
    kind: ComputerRevokeKindSchema,
    // Only for `thisTime`: the chat or terminal to take it from; absent takes it from every agent that holds it.
    nodeId: z.string().min(1).optional()
});
export type ComputerRevokePayload = z.infer<typeof ComputerRevokePayloadSchema>;

// False when there was nothing to take back: another client was first, or the turn ended.
export const ComputerRevokeResultSchema = z.object({
    removed: z.boolean()
});

export const COMPUTER_REQUEST_SCHEMAS = {
    'computer.status': { payload: EmptySchema, result: ComputerUseStatusSchema },
    'computer.setEnabled': { payload: ComputerUseSetEnabledPayloadSchema, result: ComputerUseStatusSchema },
    'computer.approvals': { payload: EmptySchema, result: ComputerApprovalsSchema },
    'computer.answer': { payload: ComputerAnswerPayloadSchema, result: ComputerAnswerResultSchema },
    // Quits the helper and starts it again, which is when macOS applies a Screen Recording grant.
    'computer.restart': { payload: EmptySchema, result: ComputerUseStatusSchema },
    'computer.control': { payload: ComputerControlPayloadSchema, result: ComputerUseStatusSchema },
    'computer.requestGrant': { payload: ComputerRequestGrantPayloadSchema, result: ComputerRequestGrantResultSchema },
    'computer.setLanguage': { payload: ComputerSetLanguagePayloadSchema, result: EmptySchema },
    'computer.grants': { payload: EmptySchema, result: ComputerAppGrantsSchema },
    'computer.revoke': { payload: ComputerRevokePayloadSchema, result: ComputerRevokeResultSchema }
} as const;

export const COMPUTER_EVENT_SCHEMAS = {
    'computer.status': ComputerUseStatusSchema,
    'computer.approvals': ComputerApprovalsSchema,
    'computer.grants': ComputerAppGrantsSchema
} as const;
