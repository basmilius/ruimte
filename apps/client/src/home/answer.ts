import type { ChatState } from '@adecore/agents-react/state';
import type { UiBlock } from '@adecore/intelligent-ui';

type Item = ChatState['items'][string];
type Thread = Pick<ChatState, 'items' | 'order'>;
type Written = Pick<UiBlock, 'start' | 'end' | 'complete'>;

/* The tools that write the page of a device, as every CLI that runs them names them at the end. */
const PAGE_TOOLS = /(?:^|[^a-z])home_(?:layout|fill|card)$/;
/* A reply to a change says that it is done in a sentence or two; a longer one answers something as well. */
const SHORT_REPLY = 280;

/* What a person asked last and what became of it, for the panel over the prompt box. */
export interface Exchange {
    /* The message that started it, which names it for as long as it is the last. */
    id: string;
    question: string;
    /* It is nothing but text, so it can be sent again as it was. */
    repeatable: boolean;
    /* What the person asked before it in the same chat. */
    before: string | null;
    /* When the answer came, or the question while there is none. */
    at: number;
    answer: Extract<Item, { kind: 'assistant' }> | null;
    failure: string | null;
    /* The agent wrote the page, and its words only say so. */
    changesPage: boolean;
    /* It placed cards and wrote none, which the machine may have taken back when the turn ended. */
    onlyPlaced: boolean;
}

/* The last question of a chat, or null where the person asked none. */
export function lastExchange(chat: Thread | undefined): Exchange | null {
    const items = (chat?.order ?? []).flatMap((id) => chat?.items[id] ?? []);
    const asked = items.findLastIndex((item) => item.kind === 'user');
    const question = items[asked];

    if (question?.kind !== 'user') {
        return null;
    }

    const after = items.slice(asked + 1);
    const answer = after.findLast((item) => item.kind === 'assistant' && !item.parentToolUseId && item.text.trim() !== '');
    const said = answer?.kind === 'assistant' ? answer : null;
    // Words that came after an error say that the agent went on.
    const failure = after.slice(said === null ? 0 : after.indexOf(said) + 1).findLast((item) => item.kind === 'note' && item.level === 'error');
    const before = items.slice(0, asked).findLast((item) => item.kind === 'user');
    // A card whose last write was refused says again what it said before, so the words tell what went wrong.
    const write = after.findLast((item) => item.kind === 'tool' && PAGE_TOOLS.test(item.name));
    const wrote = write?.kind === 'tool' && write.state !== 'error';
    const filled = after.some((item) => item.kind === 'tool' && item.state !== 'error' && PAGE_TOOLS.test(item.name) && !item.name.endsWith('home_layout'));

    return {
        id: question.id,
        question: question.text.trim(),
        repeatable: (question.attachments?.length ?? 0) === 0,
        before: before?.kind === 'user' ? before.text.trim() : null,
        at: (said ?? question).createdAt,
        answer: said,
        failure: failure?.kind === 'note' ? failure.text : null,
        changesPage: wrote && (said === null || ((said.ui?.length ?? 0) === 0 && said.text.length <= SHORT_REPLY)),
        onlyPlaced: !filled
    };
}

export type AnswerPart<Block> = { kind: 'words'; text: string } | { kind: 'block'; block: Block };

/* An answer in the order it was written. A block that is still being written has no end yet, so nothing from it on counts. */
export function partsOf<Block extends Written>({ text, ui }: { text: string; ui?: readonly Block[] }): AnswerPart<Block>[] {
    const parts: AnswerPart<Block>[] = [];
    let position = 0;

    const say = (until: number): void => {
        const words = text.slice(position, until).trim();

        if (words !== '') {
            parts.push({ kind: 'words', text: words });
        }
    };

    for (const block of [...(ui ?? [])].sort((first, second) => first.start - second.start)) {
        say(block.start);

        if (!block.complete) {
            return parts;
        }

        parts.push({ kind: 'block', block });
        position = Math.max(position, block.end);
    }

    say(text.length);

    return parts;
}

/*
 * How the last question stands over the prompt box: one line while it is not known yet whether an answer or a change
 * comes, the panel, the panel folded to its question, the line that says the page changed, or nothing.
 */
export type AnswerView = 'working' | 'open' | 'folded' | 'updated' | 'none';

interface Standing {
    exchange: Exchange | null;
    running: boolean;
    /* What the person did with this exchange, if anything. */
    put: 'open' | 'folded' | 'closed' | undefined;
    /* It ran while this window showed Home, so its end is news. */
    followed: boolean;
}

export function answerView({ exchange, running, put, followed }: Standing): AnswerView {
    if (exchange === null || put === 'closed') {
        return running && exchange !== null ? 'working' : 'none';
    }

    if (exchange.changesPage && exchange.failure === null && (running || !exchange.onlyPlaced)) {
        return running ? 'working' : followed ? 'updated' : 'none';
    }

    if (exchange.answer === null && exchange.failure === null) {
        // One that follows on an answer waits where that one stood.
        return !running ? 'none' : exchange.before === null ? 'working' : (put ?? 'open');
    }

    return put ?? (followed ? 'open' : 'folded');
}
