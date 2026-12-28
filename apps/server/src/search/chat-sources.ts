import { searchThreadItems } from '@adecore/agents/chat';
import type { ChatItem, ProjectSearchHit, ProjectSearchResult, Task } from '@ruimte/contracts';
import { itemsOfChat, type ChatThreads } from '../chat/project-search.ts';
import { FileCache } from '../disk/file-cache.ts';
import type { SearchSource, SourceFound, SourceSearch } from './project-search.ts';
import { titleMatcher } from './title-match.ts';

/* One long chat about the subject would otherwise fill the whole list. */
const HITS_PER_CHAT = 20;
/* The characters of the messages kept between two searches, over all chats of one source. */
const KEPT_CHARACTERS = 40_000_000;

export interface SearchedChat {
    chatId: string;
    title: string;
    /* The title of the chat that opened it. */
    openedBy?: string;
}

interface StoredThreads extends ChatThreads {
    /* The files a stored thread is read from. */
    filesOf(chatId: string): readonly string[];
}

interface ChatSourceDeps extends StoredThreads {
    chatsOf(projectId: string): readonly SearchedChat[];
}

/* The messages of chats, each thread read from disk once for as long as its files stay as they are. */
export class ChatSource implements SearchSource {
    private readonly deps: ChatSourceDeps;
    private readonly threads: ChatThreads;
    private readonly stored = new FileCache<readonly ChatItem[] | null>({ limit: KEPT_CHARACTERS, sizeOf: charactersIn });

    constructor(deps: ChatSourceDeps) {
        this.deps = deps;
        this.threads = {
            loadedItems: (chatId) => deps.loadedItems(chatId),
            readStored: (chatId) => this.stored.get(chatId, deps.filesOf(chatId), async () => messagesOf(await deps.readStored(chatId)))
        };
    }

    /* One chat after the other, so a long history never has more than one whole thread in memory, and every chat, since the newest message may stand in the last one. */
    async find({ projectId, query, stopped }: SourceSearch): Promise<Required<SourceFound>> {
        const hits: ProjectSearchHit[] = [];
        const failed: ProjectSearchResult['failed'] = [];
        let truncated = false;

        for (const { chatId, title, openedBy } of this.deps.chatsOf(projectId)) {
            if (stopped()) {
                break;
            }

            const items = await itemsOfChat(this.threads, chatId);

            if (items === null) {
                failed.push({ title, reason: 'The chat could not be read' });
                continue;
            }

            const found = searchThreadItems(items, query, { limit: HITS_PER_CHAT + 1 });

            truncated ||= found.length > HITS_PER_CHAT;

            for (const { itemId, snippet, matchStart, matchLength, createdAt } of found.slice(0, HITS_PER_CHAT)) {
                hits.push({
                    type: 'message',
                    chatId,
                    itemId,
                    title,
                    snippet,
                    matchStart,
                    matchLength,
                    at: createdAt,
                    ...(openedBy === undefined ? {} : { openedBy })
                });
            }
        }

        return { hits, truncated, failed };
    }

    release(): void {
        this.stored.clear();
    }
}

interface AgentSourceDeps extends ChatSourceDeps {
    tasksOf(projectId: string): readonly Task[];
    /* Whether the messages of this chat can be found, here or among the chats a person sees. */
    searchable(chatId: string): boolean;
    titleOf(nodeId: string): string | null;
}

/*
 * The work of agents that stand in no view: what they said, and what they answered once their chat is gone. The machine
 * clears such a chat thirty days after its task settled, while the task keeps its result until the chat that gave it goes.
 */
export class AgentSource implements SearchSource {
    private readonly deps: AgentSourceDeps;
    private readonly chats: ChatSource;

    constructor(deps: AgentSourceDeps) {
        this.deps = deps;
        this.chats = new ChatSource(deps);
    }

    async find(search: SourceSearch): Promise<SourceFound> {
        const found = await this.chats.find(search);

        return { ...found, hits: [...found.hits, ...this.results(search)] };
    }

    release(): void {
        this.chats.release();
    }

    private results({ projectId, query }: SourceSearch): ProjectSearchHit[] {
        const matchTitle = titleMatcher(query);

        return this.deps.tasksOf(projectId).flatMap((task): ProjectSearchHit[] => {
            const { result } = task;

            if (result === null || (task.machine === undefined && this.deps.searchable(task.childId))) {
                return [];
            }

            const match = matchResult(result.text, query) ?? matchTitle(task.title);

            if (match === null) {
                return [];
            }

            const openedBy = this.deps.titleOf(task.parentId);

            return [
                {
                    type: 'result',
                    taskId: task.id,
                    title: task.title,
                    ...match,
                    at: task.settledAt ?? result.at,
                    ...(openedBy === null ? {} : { openedBy })
                }
            ];
        });
    }
}

/* A result is Markdown, as the message it was taken from. */
function matchResult(text: string, query: string): { snippet: string; matchStart: number; matchLength: number } | null {
    const [hit] = searchThreadItems([{ kind: 'assistant', id: 'result', createdAt: 0, turnId: null, text, streaming: false }], query, { limit: 1 });

    return hit === undefined ? null : { snippet: hit.snippet, matchStart: hit.matchStart, matchLength: hit.matchLength };
}

/* The tool calls are most of a thread and nothing searches them. */
function messagesOf(items: readonly ChatItem[] | null): readonly ChatItem[] | null {
    return items?.filter((item) => item.kind === 'user' || (item.kind === 'assistant' && !item.parentToolUseId)) ?? null;
}

function charactersIn(items: readonly ChatItem[] | null): number {
    return (items ?? []).reduce((sum, item) => sum + ('text' in item && typeof item.text === 'string' ? item.text.length : 0), 0);
}
