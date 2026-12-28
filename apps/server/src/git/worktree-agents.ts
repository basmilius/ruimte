import { isWithin } from '@adecore/utils/path';
import type { ChatInfo, GitRepo, SessionInfo } from '@ruimte/contracts';
import { realOrNull } from '../disk/real-path.ts';
import { withinLimit } from '../timers.ts';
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
    /* In a turn that waits for the person's answer. A finished turn reads as idle, so this one goes on where it was. */
    waiting: boolean;
}

const STOP_REASON = 'the worktree this agent worked in was merged or removed';

// A person waits for this between a click and what it does, so a folder on a stuck volume does not hold it up for long.
const LOOKUP_LIMIT_MS = 3_000;

/* Every chat and terminal. A chat is in a turn while it has one, a terminal while the hooks of its live agent say it runs. */
function everyAgent({ chats, sessions }: Pick<WorktreeAgentSources, 'chats' | 'sessions'>): FoundAgent[] {
    return [
        ...chats().map((chat) => ({
            nodeId: chat.chatId,
            cwd: chat.cwd,
            working: chat.activeTurnId !== null,
            waiting: false,
            live: chat.running
        })),
        ...sessions().map(({ sessionId, cwd, agent, exited }) => ({
            nodeId: sessionId,
            cwd,
            working: agent?.live === true && agent.status === 'running',
            waiting: agent?.live === true && agent.status === 'needs-you',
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
 * The nodes of the agents in a turn on the files of these checkouts, one that waits for an approval included.
 * An agent works in every repository of its folder, so one in a folder of several counts for each. One in a
 * worktree or a repository nested in a checkout does not count for the checkout around it.
 */
export async function agentsWorkingIn(
    sources: Pick<WorktreeAgentSources, 'chats' | 'sessions'>,
    checkouts: readonly string[],
    reposOf: (folder: string) => Promise<{ repos: readonly Pick<GitRepo, 'path'>[] }> = cachedRepos,
    realOf: (path: string) => Promise<string | null> = realOrNull
): Promise<string[]> {
    // A project opened through a symlink spells its checkouts that way, while an agent in the same folder may have the real path.
    const sameSpelling = async (paths: readonly string[]): Promise<Set<string>> => {
        const real = paths.map((path) => withinLimit(realOf(path), LOOKUP_LIMIT_MS, () => new Error(`Reading ${path} takes too long.`)));
        const found = await Promise.allSettled(real);

        return new Set(paths.map((path, index) => (found[index]?.status === 'fulfilled' ? (found[index].value ?? path) : path)));
    };

    const working = everyAgent(sources).filter((agent) => agent.working || agent.waiting);

    const [asked, ...lists] = await Promise.all([
        sameSpelling(checkouts),
        ...working.map(async (agent) => {
            try {
                const { repos } = await withinLimit(reposOf(agent.cwd), LOOKUP_LIMIT_MS, () => new Error(`Reading ${agent.cwd} takes too long.`));

                return await sameSpelling(repos.map((repo) => repo.path));
            } catch {
                // An agent whose folder cannot be read, or not in time, is in none of these.
                return new Set<string>();
            }
        })
    ]);

    return working.filter((_, index) => [...(lists[index] ?? [])].some((path) => asked.has(path))).map((agent) => agent.nodeId);
}
