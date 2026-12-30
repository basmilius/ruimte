import type { ChatInfo, ChatQueuedMessage } from '@ruimte/contracts';

type QueueInfo = Pick<ChatInfo, 'activeTurnId' | 'queue' | 'queuePaused' | 'queueAsked' | 'queueStops' | 'resumeAt'>;

export function isTask(message: Pick<ChatQueuedMessage, 'steering'>): boolean {
    return message.steering !== true;
}

/*
 * The messages of a chat at rest that go out only once a person says so: after a question the agent ended its reply
 * with, a pause, a stop or an error. One the agent never got (`undelivered`) waits for them whatever the list does.
 */
export function heldTasks(info: QueueInfo | undefined): readonly ChatQueuedMessage[] {
    if (info === undefined || info.activeTurnId !== null || info.resumeAt !== undefined) {
        return [];
    }

    const held = info.queuePaused === true || info.queueAsked !== undefined || info.queueStops === true;

    return (info.queue ?? []).filter((message) => message.undelivered !== undefined || (held && isTask(message)));
}

/* What holds the queue, as one value to compare. */
export function holdOf({ queuePaused, queueStops, queueAsked }: QueueInfo): string {
    return JSON.stringify([queuePaused === true, queueStops === true, queueAsked?.turnId ?? null]);
}

/* The paragraph a reply ends with, which holds the question it asks; null where a block of code or UI ends it. */
export function closingQuestion(reply: string): string | null {
    const last = reply
        .trim()
        .split(/\n\s*\n/)
        .at(-1);

    return last === undefined || last === '' || last.endsWith('```') ? null : last;
}
