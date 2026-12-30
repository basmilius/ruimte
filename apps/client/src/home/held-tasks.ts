import type { UiNode } from '@adecore/intelligent-ui';
import type { ChatAssistantItem, ChatInfo, ChatQueuedMessage } from '@ruimte/contracts';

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

/* What a reply asks at its end, and the labels of the choices it offers. */
export interface ClosingQuestion {
    text: string | null;
    options: readonly string[];
}

/* Null where a block of code ends it. */
function lastParagraph(text: string): string | null {
    const last = text
        .trim()
        .split(/\n\s*\n/)
        .at(-1);

    return last === undefined || last === '' || last.endsWith('```') ? null : last;
}

function choiceLabels(node: UiNode): string[] {
    if (node.type !== 'Choice') {
        return node.children.flatMap(choiceLabels);
    }

    const label = node.children
        .map((child) => child.fallback)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();

    return label === '' ? [] : [label];
}

/* The paragraph a reply ends with holds its question. Beside choices that is the one before them, unless the one after them asks. */
export function closingQuestion({ text, ui = [], uiAnswers }: Pick<ChatAssistantItem, 'text' | 'ui' | 'uiAnswers'>): ClosingQuestion {
    for (const block of ui.toReversed()) {
        const options = uiAnswers?.[block.id] === undefined ? block.nodes.flatMap(choiceLabels) : [];

        if (options.length > 0) {
            const after = lastParagraph(text.slice(block.end));

            return { text: after?.includes('?') ? after : (lastParagraph(text.slice(0, block.start)) ?? after), options };
        }
    }

    return { text: lastParagraph(text), options: [] };
}
