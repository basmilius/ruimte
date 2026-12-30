import { z } from 'zod';

/*
 * What a window that closes a project asks of the project's auxiliary windows. Over a channel of the pages themselves,
 * since the shell passes a message on only for a window that shows a project, and a project is closed from Home too.
 */
const CHANNEL = 'ruimte.leaveProject';

const StepSchema = z.enum(['save', 'leave']);
export type LeaveStep = z.infer<typeof StepSchema>;

const MessageSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('ask'), id: z.string(), project: z.string(), step: StepSchema }),
    z.object({ type: z.literal('answer'), id: z.string(), aux: z.string(), done: z.boolean() })
]);
type LeaveMessage = z.infer<typeof MessageSchema>;

function openChannel(take: (message: LeaveMessage) => void): { say(message: LeaveMessage): void; close(): void } {
    const channel = new BroadcastChannel(CHANNEL);

    channel.onmessage = (event: MessageEvent<unknown>) => {
        const parsed = MessageSchema.safeParse(event.data);

        if (parsed.success) {
            take(parsed.data);
        }
    };

    return {
        say: (message) => channel.postMessage(message),
        close: () => channel.close()
    };
}

/* `answer` hears each auxiliary window say whether it did the step. */
export function askToLeave(project: string, step: LeaveStep, answer: (aux: string, done: boolean) => void): () => void {
    const id = crypto.randomUUID();

    const channel = openChannel((message) => {
        if (message.type === 'answer' && message.id === id) {
            answer(message.aux, message.done);
        }
    });

    channel.say({ type: 'ask', id, project, step });

    return channel.close;
}

/* The side of the auxiliary window. `take` answers whether the step is done. */
export function answerToLeave(project: string, aux: string, take: (step: LeaveStep) => Promise<boolean>): () => void {
    const channel = openChannel((message) => {
        if (message.type === 'ask' && message.project === project) {
            const { id } = message;

            void take(message.step).then((done) => channel.say({ type: 'answer', id, aux, done }));
        }
    });

    return channel.close;
}
