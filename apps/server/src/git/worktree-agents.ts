import { isWithin } from '@adecore/utils/path';
import type { ChatInfo, GitRepo, SessionInfo } from '@ruimte/contracts';
import { cachedRepos } from './repo-cache.ts';
import type { WorktreeAgent, WorktreeAgents } from './worktree-merge.ts';

interface WorktreeAgentSources {
    chats(): readonly ChatInfo[];
    sessions(): readonly SessionInfo[];
    /* Stops a node the way a person stopping it does, ending the agents it opened as well. */
    stopNode(nodeId: string, reason: string): Promise<void>;
}

interface FoundAgent extends WorktreeAgent {
    cwd: string;
}

const STOP_REASON = 'the worktree this agent worked in was merged or removed';

/* Every chat and terminal. A chat is in a turn while it has one, a terminal while the hooks of its live agent say it runs. */
function everyAgent({ chats, sessions }: Pick<WorktreeAgentSources, 'chats' | 'sessions'>): FoundAgent[] {
    return [
        ...chats().map((chat) => ({
            nodeId: chat.chatId,
            cwd: chat.cwd,
            working: chat.activeTurnId !== null,
            live: chat.running
        })),
        ...sessions().map(({ sessionId, cwd, agent, exited }) => ({
            nodeId: sessionId,
            cwd,
            working: agent?.live === true && agent.status === 'running',
            live: !exited
        }))
    ];
}

/*
 * The chats and terminals working in a worktree, as the daemon sees them: every one whose folder is
 * inside it, and the node the worktree was made for wherever its folder is now.
 */
export function worktreeAgents(sources: WorktreeAgentSources): WorktreeAgents {
    return {
        in(path, nodeId) {
            return everyAgent(sources)
                .filter((agent) => agent.nodeId === nodeId || isWithin(path, agent.cwd))
                .map((agent) => ({ nodeId: agent.nodeId, working: agent.working, live: agent.live }));
        },
        stop: (nodeId) => sources.stopNode(nodeId, STOP_REASON)
    };
}

/*
 * The nodes of the agents in a turn on the files of these checkouts. An agent works in every repository of
 * its folder, so one in a folder of several counts for each. One in a worktree or a repository nested in a
 * checkout does not count for the checkout around it.
 */
export async function agentsWorkingIn(
    sources: Pick<WorktreeAgentSources, 'chats' | 'sessions'>,
    checkouts: readonly string[],
    reposOf: (folder: string) => Promise<{ repos: readonly Pick<GitRepo, 'path'>[] }> = cachedRepos
): Promise<string[]> {
    const asked = new Set(checkouts);
    const working = everyAgent(sources).filter((agent) => agent.working);
    // An agent whose folder cannot be read is in none of these.
    const lists = await Promise.allSettled(working.map((agent) => reposOf(agent.cwd)));

    return working
        .filter((_, index) => {
            const list = lists[index];

            return list?.status === 'fulfilled' && list.value.repos.some((repo) => asked.has(repo.path));
        })
        .map((agent) => agent.nodeId);
}
