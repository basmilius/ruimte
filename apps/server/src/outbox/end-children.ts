import type { ChatCore } from '@adecore/agents/chat';
import type { AgentLineageStore, TaskStore } from '@adecore/agents/coordination';
import { endChildren } from '@adecore/agents/coordination';
import { errorText } from '../error-text.ts';
import { isPlaceless, openerOf } from '../opener.ts';
import type { SessionManager } from '../sessions/manager.ts';
import type { EndChildrenEntry, OutboxEntry, OutboxStore, OutboxWork } from './outbox.ts';

/* What a chat child's thread and a canceled task say about why they ended. */
export const ENDED_REASON = 'the agent that opened this chat was stopped';

/* Ruimte's work that would start or wake an agent again, beside what tasks owe. */
const REVIVING: readonly OutboxEntry['kind'][] = ['start-agent', 'run-before-start', 'resume-run', 'deliver-message'];

interface EndChildrenWiringDeps {
    lineage: AgentLineageStore;
    outbox: OutboxStore;
    tasks: TaskStore;
    chats: Pick<ChatCore, 'get' | 'stop'>;
    sessions: Pick<SessionManager, 'get' | 'end'>;
    enqueue(projectId: string, target: string, work: OutboxWork): Promise<void>;
    now?: () => number;
    log?: (line: string) => void;
    ended?: (nodeIds: readonly string[]) => Promise<void>;
    /* Ends what runs on another machine for a node, which nothing here shows. */
    remoteStop?: ((nodeId: string) => Promise<void>) | undefined;
    /* Whether another project of this machine places the node, as it does the opener of an agent started there with `project`. */
    placedElsewhere?: (nodeId: string, projectId: string) => boolean;
}

export interface EndChildrenWiring {
    /* Called on every stop or delete of a node. Owes ending the agents it opened and answers how many that is. */
    owe(nodeId: string): Promise<number>;
    handler(entry: EndChildrenEntry): Promise<void>;
    /*
     * Stops one node the way a stop of its parent would, for a person who stops a task from the chat that
     * gave it: its open task is canceled first, so nobody is woken, and its own agents are owed an end.
     */
    stopNode(nodeId: string, reason: string): Promise<void>;
    /* The agents stopping this node would end that still run; this is what `agent.children` answers. */
    children(nodeId: string): string[];
    /* For `ProjectIndex.onPlaces`. A node that left the document takes its agents with it, however it left. */
    places(projectId: string, ids: ReadonlySet<string>): void;
    /* From here on `places` owes at once; what the index said before (warming it at start) is looked at now. */
    start(): void;
}

export function wireEndChildren({
    lineage,
    outbox,
    tasks,
    chats,
    sessions,
    enqueue,
    now = Date.now,
    log = console.error,
    ended,
    remoteStop,
    placedElsewhere = () => false
}: EndChildrenWiringDeps): EndChildrenWiring {
    const ending = endChildren({
        lineage,
        tasks,
        outbox: { list: () => outbox.list(), enqueue, remove: (entryId) => outbox.remove(entryId) },
        reviving: REVIVING,
        reason: ENDED_REASON,
        stop: async (nodeId, reason) => {
            await chats.stop(nodeId, reason);
            await sessions.end(nodeId);
            await remoteStop?.(nodeId);
        },
        ended,
        now
    });
    const live = (nodeId: string): boolean => {
        const chat = chats.get(nodeId);
        return chat ? chat.running || chat.info.activeTurnId !== null : sessions.get(nodeId)?.exited === false;
    };
    const { owe } = ending;
    // The index is warmed before the outbox can take work, so what it says until then waits here.
    let early: Map<string, ReadonlySet<string>> | null = new Map();
    const places = (projectId: string, ids: ReadonlySet<string>): void => {
        if (early !== null) {
            early.set(projectId, ids);
            return;
        }
        /* An agent another machine's agent opened has its opener there, a chat Voice started has a Voice
           session for one, and one started with `project` has it in another project here: none of them
           is ever in this project, and a Voice session that ends leaves what it started running. */
        for (const openedBy of new Set(
            lineage
                .orphans(projectId, ids)
                .filter(
                    (orphan) =>
                        lineage.peerOf(orphan.nodeId) === null && !isPlaceless(openerOf(orphan.openedBy)) && !placedElsewhere(orphan.openedBy, projectId)
                )
                .map((orphan) => orphan.openedBy)
        )) {
            void owe(openedBy).catch((e: unknown) => log(`Owing the end of the agents ${openedBy} opened failed: ${errorText(e)}`));
        }
    };
    const stopNode = async (nodeId: string, reason: string): Promise<void> => {
        await owe(nodeId);
        await ending.end([nodeId], reason);
    };
    return {
        owe,
        stopNode,
        handler: ending.handler,
        children: (nodeId) => lineage.descendants(nodeId).filter(live),
        places,
        start: () => {
            const waiting = early ?? new Map<string, ReadonlySet<string>>();
            early = null;
            for (const [projectId, ids] of waiting) {
                places(projectId, ids);
            }
        }
    };
}
