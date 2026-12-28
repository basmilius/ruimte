import { searchThreadItems } from '@adecore/agents/chat';
import { isHiddenCanvasView } from '@ruimte/contracts';
import type { ChatFinder, FoundMessage } from '../context/agent-host.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { chatsLocatedIn, chatsOfViews, itemsOfChat, type ChatThreads } from './project-search.ts';

const MAX_FOUND = 20;

// Keeps one long chat about the subject from filling the whole answer.
const FOUND_PER_CHAT = 3;

/*
 * The search behind `find` of `context_list`: the messages of the chats a person can open in the project, newest
 * first. Every chat is searched before the cut, since the newest message may stand in the last one.
 */
export function agentChatSearch(projects: Pick<ProjectStore, 'read' | 'locate'>, threads: ChatThreads): ChatFinder {
    return {
        find: async (projectId, query, exceptChatId) => {
            const views = (await projects.read(projectId)).views.filter((view) => !isHiddenCanvasView(view));
            const chats = chatsLocatedIn(chatsOfViews(views), projectId, (chatId) => projects.locate(chatId));
            const found: FoundMessage[] = [];
            let more = false;
            let unread = 0;

            for (const { chatId, title } of chats) {
                if (chatId === exceptChatId) {
                    continue;
                }

                const items = await itemsOfChat(threads, chatId);

                if (items === null) {
                    unread += 1;
                    continue;
                }

                const hits = searchThreadItems(items, query, { limit: FOUND_PER_CHAT + 1 });
                more ||= hits.length > FOUND_PER_CHAT;
                found.push(
                    ...hits.slice(0, FOUND_PER_CHAT).map(({ author, snippet, createdAt }): FoundMessage => ({ chatId, title, author, snippet, createdAt }))
                );
            }

            found.sort((left, right) => right.createdAt - left.createdAt);

            return { found: found.slice(0, MAX_FOUND), more: more || found.length > MAX_FOUND, unread };
        }
    };
}
