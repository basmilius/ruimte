import { z } from 'zod';

export const ChatStartTimesPayloadSchema = z.object({
    chatIds: z.array(z.string().min(1)).max(500)
});
export type ChatStartTimesPayload = z.infer<typeof ChatStartTimesPayloadSchema>;

export const ChatStartTimesResultSchema = z.object({
    // By chat id, in milliseconds. A chat this machine has no readable record of is left out.
    startedAt: z.record(z.string(), z.number())
});
export type ChatStartTimesResult = z.infer<typeof ChatStartTimesResultSchema>;

export const CHAT_START_TIMES_REQUEST_SCHEMAS = {
    // When chats started, also those nobody opened since the machine did, which `chat.list` leaves out.
    'chat.startTimes': { payload: ChatStartTimesPayloadSchema, result: ChatStartTimesResultSchema }
} as const;
