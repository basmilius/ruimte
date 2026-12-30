import { ChatQuoteSchema } from '@adecore/agent-contracts';
import { EmptySchema } from '@adecore/agent-contracts/protocol';
import { z } from 'zod';

/*
 * What a person typed in a chat and did not send, kept by the machine per chat so it is there on their
 * other devices. Every client keeps a copy of its own, which stays the source while the link is down.
 */
export const DRAFT_LIMITS = {
    // The whole draft as JSON. A longer one stays on the device it was typed on.
    bytes: 64 * 1024
} as const;

const ids = z.array(z.string().max(4096)).max(256);

/* A composer's draft without its files. What a field means is the composer's; the machine only keeps it. */
export const DraftContentSchema = z.object({
    text: z.string(),
    // The quotes in the text. A device that does not know them still has their words.
    quotes: z.array(ChatQuoteSchema).optional(),
    // How a draft held its one quote before `quotes`. A machine may still keep one; nothing writes it.
    quote: z.string().optional(),
    quoteSource: z.string().optional(),
    mentions: ids.optional(),
    skills: ids.optional(),
    chats: ids.optional(),
    references: ids.optional(),
    referenceNames: z.record(z.string(), z.string()).optional()
});
export type DraftContent = z.infer<typeof DraftContentSchema>;

export function draftFits(draft: DraftContent): boolean {
    return new TextEncoder().encode(JSON.stringify(draft)).byteLength <= DRAFT_LIMITS.bytes;
}

export const StoredDraftSchema = z.object({
    chatId: z.string().min(1).max(256),
    // When it was saved in epoch ms, raised where needed, so a later save always has the higher one.
    rev: z.number().int().nonnegative(),
    // Null once it was sent or emptied; that is kept too, so a device that was away clears its copy.
    draft: DraftContentSchema.nullable(),
    // The device it was typed on, as the machine names it.
    device: z.string().optional(),
    // How many files are attached to it on that device, which stay there.
    files: z.number().int().positive().optional()
});
export type StoredDraft = z.infer<typeof StoredDraftSchema>;

export const DraftListResultSchema = z.object({ drafts: z.array(StoredDraftSchema) });

export const DraftSetPayloadSchema = z.object({
    chatId: z.string().min(1).max(256),
    draft: DraftContentSchema.nullable().refine((draft) => draft === null || draftFits(draft), 'A draft exceeds 64 KiB'),
    // The rev this device last had in its composer; null when it had none.
    baseRev: z.number().int().nonnegative().nullable(),
    files: z.number().int().positive().optional()
});
export type DraftSetPayload = z.infer<typeof DraftSetPayloadSchema>;

export const DraftSetResultSchema = z.object({
    // False when another device saved a different draft meanwhile, which then is `current`.
    saved: z.boolean(),
    current: StoredDraftSchema
});
export type DraftSetResult = z.infer<typeof DraftSetResultSchema>;

export const DRAFT_REQUEST_SCHEMAS = {
    'draft.list': { payload: EmptySchema, result: DraftListResultSchema },
    // Refused with `node-not-found` for a chat no open project of the machine has.
    'draft.set': { payload: DraftSetPayloadSchema, result: DraftSetResultSchema }
} as const;

export const DRAFT_EVENT_SCHEMAS = {
    // To every client of the person except the one that saved it.
    'draft.changed': StoredDraftSchema
} as const;
