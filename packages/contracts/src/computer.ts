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
    // The agent that is at work longest, for a client that does not read `sessions`: null while none is.
    session: z
        .object({
            mode: ComputerSessionModeSchema,
            // The chat or terminal whose agent drives it; null when none on this machine does.
            nodeId: z.string().nullable()
        })
        .nullable()
        .optional(),
    // Every agent at work, the longest first; absent from a machine that lets one at a time.
    sessions: z
        .array(
            z.object({
                nodeId: z.string().nullable(),
                mode: ComputerSessionModeSchema,
                // The app it operated last; null when it has yet to.
                app: z.object({ name: z.string(), bundleId: z.string() }).nullable()
            })
        )
        .optional(),
    // The chats and terminals whose agents wait for an app another acts in; absent when none does.
    waiting: z.array(z.string()).optional(),
    // The same wait with the app and who has it; absent when none waits and from a machine that names only the waiters.
    waitingFor: z
        .array(
            z.object({
                nodeId: z.string(),
                bundleId: z.string(),
                // The agent that acts in the app, and the name of its chat; null between two holders.
                holder: z.object({ nodeId: z.string(), title: z.string().nullable() }).nullable()
            })
        )
        .optional(),
    // The screen without a panel for the apps agents open; absent until the helper said whether this Mac can have one.
    agentScreen: z
        .object({
            enabled: z.boolean(),
            // Why this Mac has none: `shared-spaces` until its screens have separate Spaces, else `unsupported`. Null when it can.
            problem: z.string().nullable()
        })
        .optional()
});
export type ComputerUseStatus = z.infer<typeof ComputerUseStatusSchema>;

export const ComputerUseSetEnabledPayloadSchema = z.object({
    enabled: z.boolean(),
    // The interface language of the client that turned it on, which the helper's pill then speaks.
    language: z.string().min(2).max(16).optional()
});

// Whether the apps an agent opens go to a screen of their own. Off by default; turning it off brings their windows back.
export const ComputerSetAgentScreenPayloadSchema = z.object({ enabled: z.boolean() });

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

/*
 * What a person presses on the node of an agent at work: the items of the helper's menu bar item,
 * `takeOver`, which brings the agent's window to the person and came with `computer.frame`, and
 * `toAgentScreen`, which sends it to the screen for agents and came with `computer.setAgentScreen`.
 */
export const ComputerControlActionSchema = z.enum(['pause', 'resume', 'stop', 'takeOver', 'toAgentScreen']);
export type ComputerControlAction = z.infer<typeof ComputerControlActionSchema>;

export const ComputerControlPayloadSchema = z.object({
    action: ComputerControlActionSchema,
    // The chat or terminal whose agent it is about; absent for every agent at work.
    nodeId: z.string().min(1).optional()
});

/* The window an agent works in, for the person who follows it in the chat. */
export const ComputerFramePayloadSchema = z.object({
    // The chat or terminal whose agent it is.
    nodeId: z.string().min(1),
    // How many pixels wide the picture may be.
    width: z.number().int().min(1).max(4096),
    // The `stamp` of the picture the client shows, so one that did not change is not sent again.
    since: z.string().optional()
});
export type ComputerFramePayload = z.infer<typeof ComputerFramePayloadSchema>;

export const ComputerPictureSchema = z.object({
    // A JPEG as base64; null when it is still the one of `since`.
    image: z.string().nullable(),
    stamp: z.string(),
    width: z.number(),
    height: z.number(),
    // How many of its pixels are one point of the window, so a client never shows the window larger than the app draws it.
    scale: z.number(),
    title: z.string().nullable(),
    // The agent's cursor as fractions of the picture, with what it shows; null while it stands outside the window.
    cursor: z.object({ x: z.number(), y: z.number(), state: z.string() }).nullable(),
    // The app draws nothing new where its window is now, so the picture may be old.
    still: z.boolean(),
    // The window stands on the screen for agents, where the person does not see it.
    agentScreen: z.boolean().optional()
});
export type ComputerPicture = z.infer<typeof ComputerPictureSchema>;

export const ComputerFrameSchema = z.object({
    // The Mac is locked or another person is on it.
    locked: z.boolean(),
    // Null while the agent has no window.
    picture: ComputerPictureSchema.nullable()
});
export type ComputerFrame = z.infer<typeof ComputerFrameSchema>;

/*
 * The same window as live video, for as long as the client watches. A client may watch more than once,
 * so it names each watch itself.
 */
export const ComputerWatchPayloadSchema = z.object({
    watchId: z.string().min(1).max(64),
    // The chat or terminal whose agent it is.
    nodeId: z.string().min(1),
    // How many pixels wide the picture may be.
    width: z.number().int().min(1).max(4096)
});
export type ComputerWatchPayload = z.infer<typeof ComputerWatchPayloadSchema>;

export const ComputerUnwatchPayloadSchema = z.object({ watchId: z.string() });

/* What a watched window is, on change; its pixels come as `computer.video`. */
export const ComputerViewSchema = z.object({
    watchId: z.string(),
    // The Mac is locked or another person is on it.
    locked: z.boolean(),
    // Null while the agent has no window.
    picture: ComputerPictureSchema.omit({ image: true, stamp: true }).nullable(),
    // The machine stopped filming and the watch is gone; a client that still looks watches again.
    ended: z.boolean().optional()
});
export type ComputerView = z.infer<typeof ComputerViewSchema>;

/* The head of one frame of the video, which only travels in binary (`live-frame.ts`). */
export const ComputerVideoHeadSchema = z.object({
    watchId: z.string(),
    sequence: z.number().int().min(0),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
    format: z.literal('h264'),
    keyFrame: z.boolean()
});

/* An app by its bundle id, or by the name it shows when nothing said more. */
export const ComputerIconPayloadSchema = z.object({ app: z.string().min(1).max(256) });

export const ComputerIconResultSchema = z.object({
    // A PNG as base64; null when the app is not installed or no helper runs.
    image: z.string().nullable()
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
    'computer.setAgentScreen': { payload: ComputerSetAgentScreenPayloadSchema, result: ComputerUseStatusSchema },
    'computer.approvals': { payload: EmptySchema, result: ComputerApprovalsSchema },
    'computer.answer': { payload: ComputerAnswerPayloadSchema, result: ComputerAnswerResultSchema },
    // Quits the helper and starts it again, which is when macOS applies a Screen Recording grant.
    'computer.restart': { payload: EmptySchema, result: ComputerUseStatusSchema },
    'computer.control': { payload: ComputerControlPayloadSchema, result: ComputerUseStatusSchema },
    // Asked again after each answer for as long as somebody looks, so nothing is captured for nobody.
    'computer.frame': { payload: ComputerFramePayloadSchema, result: ComputerFrameSchema },
    // Live video and `computer.view` events until `computer.unwatch` or the channel closes. The machine films only while somebody watches.
    'computer.watch': { payload: ComputerWatchPayloadSchema, result: EmptySchema },
    'computer.unwatch': { payload: ComputerUnwatchPayloadSchema, result: EmptySchema },
    'computer.icon': { payload: ComputerIconPayloadSchema, result: ComputerIconResultSchema },
    'computer.requestGrant': { payload: ComputerRequestGrantPayloadSchema, result: ComputerRequestGrantResultSchema },
    'computer.setLanguage': { payload: ComputerSetLanguagePayloadSchema, result: EmptySchema },
    'computer.grants': { payload: EmptySchema, result: ComputerAppGrantsSchema },
    'computer.revoke': { payload: ComputerRevokePayloadSchema, result: ComputerRevokeResultSchema }
} as const;

export const COMPUTER_EVENT_SCHEMAS = {
    'computer.status': ComputerUseStatusSchema,
    'computer.approvals': ComputerApprovalsSchema,
    'computer.grants': ComputerAppGrantsSchema,
    // Only to the client that watches.
    'computer.view': ComputerViewSchema
} as const;
