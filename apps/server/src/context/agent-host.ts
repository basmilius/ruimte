import type { ActionOutput } from '@ruimte/actions';
import type { ContextSource } from '@ruimte/contracts';
import type { Reference } from '../projects/references.ts';

export type ChatReadUsage = NonNullable<ActionOutput<'context.read'>['usage']>;

/* A source as text, and for a chat the usage its first line says in words. */
export interface ContextReading {
    text: string;
    usage?: ChatReadUsage;
    image?: string;
}

/* A message of another chat that holds what an agent searched for, cut to a line around the match. */
export interface FoundMessage {
    chatId: string;
    title: string;
    author: 'person' | 'agent';
    snippet: string;
    createdAt: number;
}

export interface ChatFinder {
    /* `more` says that hits were left out, `unread` how many chats could not be read. */
    find(projectId: string, query: string, exceptChatId: string): Promise<{ found: FoundMessage[]; more: boolean; unread: number }>;
}

export interface ContextHost {
    list(targetId: string): Pick<ContextSource, 'id' | 'kind' | 'title'>[];
    /* One linked source as text; a source it cannot answer throws a `CodedError` that says why. */
    answer(targetId: string, sourceId: string, tail: number | null, subagent: string | null): Promise<ContextReading>;
    /* A source the caller reads without a line, such as a node of the canvas a chat view names. */
    answerSource(targetId: string, source: ContextSource, tail: number | null, subagent: string | null, projectId?: string): Promise<ContextReading>;
    /* What a person pointed this agent at with `#` or `@` in its messages, read again at every call. */
    referenced(targetId: string): Reference[];
    /* The source behind an id the caller may read, by a line, a reference or as its own child; null for any other. */
    sourceFor(targetId: string, sourceId: string): ContextSource | null;
}
