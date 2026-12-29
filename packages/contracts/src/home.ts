import { AgentKindSchema, ModelSelectionSchema } from '@adecore/agent-contracts';
import { ChatSendResultSchema, ChatUiLinkReadingSchema, ChatUiQueryReadingSchema } from '@adecore/agent-contracts/chat';
import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { UiBlockSchema } from '@adecore/intelligent-ui/protocol';
import { z } from 'zod';
import { ProjectIdSchema, ProjectNewChatPayloadSchema } from './project.ts';

export const HOME_MAX_CARDS = 24;

const CardIdSchema = z.string().min(1).max(64);

/*
 * A card in one of the two columns an agent writes, `first` beside Ruimte's own and `second` after it. A `wide` card
 * takes both while all three columns are in view, and is the first card of `first` otherwise.
 */
export const HomeCardSchema = z.object({
    id: CardIdSchema,
    column: z.enum(['first', 'second']),
    wide: z.boolean().optional(),
    title: z.string().min(1).max(200),
    detail: z.string().max(300).optional(),
    // A few words at the end of the head, such as the hours the card is about.
    note: z.string().max(60).optional(),
    // The name of a Lucide icon; a client that does not know it draws none.
    icon: z.string().max(64).optional(),
    // The color of the icon: `neutral`, `info`, `success`, `warning` or `danger`. Open, so a new one fails nobody.
    tone: z.string().max(32).optional(),
    // The project on the machine of this Home the card is about, whose links and repository its block reads.
    projectId: ProjectIdSchema.optional(),
    // The agent gave it a place and still writes what it says, so its block is empty.
    pending: z.boolean().optional(),
    block: UiBlockSchema,
    // Names this version of the card in `home.query`, `home.link` and `home.choose`.
    revision: z.string().min(1).max(128)
});
export type HomeCard = z.infer<typeof HomeCardSchema>;

export const HomeHeadingSchema = z.object({
    title: z.string().min(1).max(300),
    // Where the page comes from, such as the name of the routine that wrote it.
    from: z.string().max(120).optional(),
    // Whether a routine wrote it rather than the Home chat.
    routine: z.boolean().optional(),
    // When it was written, which a later change of a card leaves alone; absent on one from before this was kept.
    at: z.number().nonnegative().optional()
});
export type HomeHeading = z.infer<typeof HomeHeadingSchema>;

export const HomeDocumentSchema = z.object({
    rev: z.number().int().nonnegative(),
    // Null while no agent wrote anything.
    updatedAt: z.number().nonnegative().nullable(),
    heading: HomeHeadingSchema.nullable(),
    // In the order they stand, over both columns.
    cards: z.array(HomeCardSchema)
});
export type HomeDocument = z.infer<typeof HomeDocumentSchema>;

/* A chat of Home: a hidden chat view of the machine's Chats project. */
export const HomeChatSchema = z.object({
    projectId: ProjectIdSchema,
    chatId: z.string().min(1).max(256)
});
export type HomeChat = z.infer<typeof HomeChatSchema>;

const HomeDeviceIdSchema = z.string().min(1).max(64);

/* A device of the person with a Home of its own on this machine. */
export const HomeDeviceSchema = z.object({
    // Made by the device once and kept there. It only says which document is meant and grants nothing.
    id: HomeDeviceIdSchema,
    // What the person calls it, such as the name of their Mac or iPhone.
    name: z.string().min(1).max(120),
    // `desktop`, `web`, `iphone` or `ipad`. Open, so a new one fails nobody.
    kind: z.string().min(1).max(32)
});
export type HomeDevice = z.infer<typeof HomeDeviceSchema>;

const HomeDeviceEntrySchema = HomeDeviceSchema.extend({
    // When its page was last written; null while it is empty, and then there is nothing to take over.
    updatedAt: z.number().nonnegative().nullable()
});
export type HomeDeviceEntry = z.infer<typeof HomeDeviceEntrySchema>;

export const HomeStateSchema = z.object({
    // The device this is the Home of.
    deviceId: HomeDeviceIdSchema,
    // The chat this device last asked something in; null until it did.
    chat: HomeChatSchema.nullable(),
    // The empty chat that waits for its next question, from `home.prepare` until that question makes it `chat`.
    next: HomeChatSchema.nullable().optional(),
    // The chats of earlier questions that still have something to do, and may ask the person something. Each goes once it is done.
    leaving: z.array(HomeChatSchema).optional(),
    document: HomeDocumentSchema,
    // Every device with a Home here, this one included.
    devices: z.array(HomeDeviceEntrySchema)
});
export type HomeState = z.infer<typeof HomeStateSchema>;

export const HomeWatchPayloadSchema = z.object({ device: HomeDeviceSchema });
export type HomeWatchPayload = z.infer<typeof HomeWatchPayloadSchema>;

export const HomeTakePayloadSchema = z.object({
    deviceId: HomeDeviceIdSchema,
    from: HomeDeviceIdSchema,
    // The rev the person saw on this device, so a page written meanwhile is not replaced unseen.
    baseRev: z.number().int().nonnegative()
});
export type HomeTakePayload = z.infer<typeof HomeTakePayloadSchema>;

export const HomeForgetPayloadSchema = z.object({ deviceId: HomeDeviceIdSchema });
export type HomeForgetPayload = z.infer<typeof HomeForgetPayloadSchema>;

export const HomePreparePayloadSchema = z.object({
    // Another CLI than the chat that waits has, with the model picked there. Without one it starts as the last chat of this device did.
    provider: AgentKindSchema.optional(),
    selection: ModelSelectionSchema.optional()
});
export type HomePreparePayload = z.infer<typeof HomePreparePayloadSchema>;

const HomeCardTargetSchema = z.object({
    deviceId: HomeDeviceIdSchema,
    cardId: CardIdSchema,
    revision: z.string().min(1).max(128),
    // What a person set in the inputs of the block.
    values: z.record(z.string().max(128), z.unknown()).optional()
});

export const HomeQueryPayloadSchema = HomeCardTargetSchema.extend({ query: z.string().min(1).max(128) });
export type HomeQueryPayload = z.infer<typeof HomeQueryPayloadSchema>;

// The `readId` of each query as the person saw it, so a row that moved meanwhile opens or sends nothing else. Without it the newest reading counts.
const ReadsSchema = z.record(z.string().max(128), z.string().max(128)).optional();

export const HomeLinkPayloadSchema = HomeCardTargetSchema.extend({ nodeId: z.string().min(1).max(256), reads: ReadsSchema });
export type HomeLinkPayload = z.infer<typeof HomeLinkPayloadSchema>;

export const HomeChoosePayloadSchema = HomeCardTargetSchema.extend({
    choiceId: z.string().min(1).max(256),
    reads: ReadsSchema,
    // One per press and the same on a retry of it, which is answered with what the first one sent.
    requestId: z.string().min(1).max(128).optional()
});
export type HomeChoosePayload = z.infer<typeof HomeChoosePayloadSchema>;

export const HOME_REQUEST_SCHEMAS = {
    // Answers the Home of this device, which it makes empty the first time, and hears `home.changed` of it from then on.
    'home.watch': { payload: HomeWatchPayloadSchema, result: HomeStateSchema },
    'home.unwatch': { payload: EmptySchema, result: EmptySchema },
    // Replaces the page of this device with a copy of another's; both go their own way after. Refused with `rev-conflict` past `baseRev`.
    'home.take': { payload: HomeTakePayloadSchema, result: HomeStateSchema },
    // Drops the Home of a device the person no longer uses. One that comes back starts empty.
    'home.forget': { payload: HomeForgetPayloadSchema, result: EmptySchema },
    // The chat this device asks from, ready for another message in it, or a new one where there is none. This and `home.prepare`
    // need the `home.watch` of the connection, and are refused with `scratch-unavailable` where the machine has no Chats project.
    'home.start': { payload: ProjectNewChatPayloadSchema, result: HomeChatSchema },
    // The empty chat for the next question of this device. That question makes it the chat, and the one before it goes once it is done.
    'home.prepare': { payload: HomePreparePayloadSchema, result: HomeChatSchema },
    // A card that was rewritten meanwhile reads as `refused` with the code `block-stale`.
    'home.query': { payload: HomeQueryPayloadSchema, result: ChatUiQueryReadingSchema },
    'home.link': { payload: HomeLinkPayloadSchema, result: ChatUiLinkReadingSchema },
    // Sends the choice of a card as the next question of this device. Refused with `projects-not-reachable` when
    // it needs what the card read while agents may not reach the other projects.
    'home.choose': { payload: HomeChoosePayloadSchema, result: ChatSendResultSchema }
} as const;

export const HOME_EVENT_SCHEMAS = {
    'home.changed': HomeStateSchema
} as const;
