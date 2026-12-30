import { z } from 'zod';

export const CHAT_GLANCES_MAX = 100;

export const ChatGlancesPayloadSchema = z.object({
    chatIds: z.array(z.string().min(1)).max(CHAT_GLANCES_MAX)
});
export type ChatGlancesPayload = z.infer<typeof ChatGlancesPayloadSchema>;

export const ChatGlanceSchema = z.object({
    // In milliseconds.
    startedAt: z.number(),
    // The first line of what the chat last said, without Markdown. Absent while it said nothing.
    line: z.string().optional()
});
export type ChatGlance = z.infer<typeof ChatGlanceSchema>;

export const ChatGlancesResultSchema = z.object({
    // By chat id. A chat this machine has no readable record of is left out.
    glances: z.record(z.string(), ChatGlanceSchema)
});
export type ChatGlancesResult = z.infer<typeof ChatGlancesResultSchema>;

export const CHAT_GLANCES_REQUEST_SCHEMAS = {
    // What a list says of chats, also of those nobody opened since the machine started, which `chat.list` leaves out.
    'chat.glances': { payload: ChatGlancesPayloadSchema, result: ChatGlancesResultSchema }
} as const;
