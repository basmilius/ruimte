import { join } from 'node:path';
import { homeFolder } from '@ruimte/service/home';
import { chatsLocatedIn, chatsOfViews, chatThreadsOf } from '../chat/project-search.ts';
import { cachedRepos } from '../git/repo-cache.ts';
import { openerOf } from '../opener.ts';
import { tasksOfProject } from '../projects/hidden-agents.ts';
import { artifactSource } from '../search/artifact-source.ts';
import { AgentSource, ChatSource, type SearchedChat } from '../search/chat-sources.ts';
import { CommitSource } from '../search/commit-source.ts';
import { PlanSource } from '../search/plan-source.ts';
import { ProjectSearch } from '../search/project-search.ts';
import { realTimers } from '../timers.ts';
import type { AreaInput } from './area-deps.ts';

/* The search of a person over everything a project holds; an agent searches with `agent-chat-search.ts`, which finds no hidden chat. */
export function projectSearch(
    { runtime, projects, agents, stores, artifacts, language }: AreaInput,
    holds: (clientId: string, projectId: string) => Promise<boolean>
): ProjectSearch {
    const { index, hiddenAgents } = projects.store;
    const folder = homeFolder(runtime.config.home, 'chats');
    const threads = {
        ...chatThreadsOf(agents.chats),
        // A thread is its record and the log of what came after it.
        filesOf: (chatId: string) => ['.json', '.log'].map((extension) => join(folder, `${encodeURIComponent(chatId)}${extension}`))
    };
    // The same rule holdsProject applies: a chat id written into this project's file may be another project's chat.
    const seenChats = (projectId: string): SearchedChat[] =>
        chatsLocatedIn(chatsOfViews(index.viewsOf(projectId) ?? []), projectId, (chatId) => index.locate(chatId));
    // The run of a routine is read beside the routine and has no chat that opened it.
    const agentChats = (projectId: string): SearchedChat[] =>
        hiddenAgents.inProject(projectId).flatMap(({ node, openedBy }) => {
            if (node.kind !== 'chat' || openerOf(openedBy).kind !== 'node' || index.placed(node.id)) {
                return [];
            }

            const opener = index.titleFor(openedBy);

            return [{ chatId: node.id, title: node.title, ...(opener === null ? {} : { openedBy: opener }) }];
        });

    return new ProjectSearch({
        holds,
        timers: realTimers,
        sources: {
            chats: new ChatSource({ ...threads, chatsOf: seenChats }),
            agents: new AgentSource({
                ...threads,
                chatsOf: agentChats,
                tasksOf: (projectId) => tasksOfProject(stores.tasks.all(), projectId, hiddenAgents),
                searchable: (chatId) => index.agentSource(chatId)?.kind === 'chat',
                titleOf: (nodeId) => index.titleFor(nodeId)
            }),
            plans: new PlanSource({ plans: agents.plans, chatsOf: (projectId) => [...seenChats(projectId), ...agentChats(projectId)] }),
            output: artifactSource({ artifacts: artifacts.artifacts, titleOf: (chatId) => index.titleFor(chatId) }),
            commits: new CommitSource({
                reposOf: async (projectId) => {
                    const project = index.folderOf(projectId);

                    return project === null ? [] : (await cachedRepos(project)).repos;
                },
                chatsOf: async (cwd, hashes) => {
                    const known = await language.origins.certainChats(cwd, hashes);

                    return new Map([...known].map(([hash, chats]) => [hash, chats.map((chat) => index.titleFor(chat.chatId) || chat.title)]));
                }
            })
        }
    });
}
