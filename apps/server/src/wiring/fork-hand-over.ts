import type { Clock } from '@adecore/agents/coordination';
import type { GivenWork, WakeHandOver } from '../chat/continue-on.ts';
import { errorText } from '../error-text.ts';
import { wakeHandOver } from '../outbox/hand-over.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { givenWork } from '../tasks/given-work.ts';
import { showWaitingMessages } from './agent-messages.ts';
import type { AgentStores, AgentsBundle } from './agents.ts';

interface ForkHandOverDeps {
    stores: Pick<AgentStores, 'outbox' | 'notices' | 'tasks' | 'lineage'>;
    agents: Pick<AgentsBundle, 'chats' | 'chatManager' | 'outboxLink'>;
    projects: Pick<ProjectStore, 'index' | 'hiddenAgents'>;
    clock: Pick<Clock, 'now'>;
}

/* What a chat hands to the fork that goes on with its work. */
export interface ForkHandOver {
    wakes: WakeHandOver;
    given: GivenWork;
    /* Finishes what a restart cut short, before anything owed runs. */
    recover(): Promise<void>;
}

export function forkHandOver({ stores, agents, projects, clock }: ForkHandOverDeps): ForkHandOver {
    const { outbox, notices, tasks, lineage } = stores;
    const { chats, chatManager, outboxLink } = agents;
    const wakes = wakeHandOver({
        outbox,
        notices,
        enqueue: (projectId, target, work) => outboxLink.enqueue(projectId, target, work),
        show: (chatId) => showWaitingMessages(notices, chats, chatId),
        hold: (chatId) => outboxLink.hold(chatId)
    });
    const given = givenWork({
        tasks,
        lineage,
        hiddenAgents: projects.hiddenAgents,
        outbox,
        chats,
        load: (chatId) => chatManager.loadStored(chatId),
        enqueue: (projectId, target, work, notBefore) => outboxLink.enqueue(projectId, target, work, notBefore),
        titleFor: (nodeId) => projects.index.titleFor(nodeId),
        isChat: (nodeId) => projects.index.agentSource(nodeId)?.kind === 'chat',
        now: () => clock.now()
    });

    return {
        wakes,
        given,
        recover: async () => {
            for (const handOver of tasks.unsettled()) {
                const { fromId, toId } = handOver;

                try {
                    await Promise.all([chatManager.loadStored(fromId), chatManager.loadStored(toId)]);
                    await wakes.passWakes(fromId, toId);
                    chatManager.continuedInFork(fromId, chats.get(toId)?.info.account);
                    await given.finish(handOver);
                } catch (e) {
                    console.error('Finishing the hand-over of a chat failed:', errorText(e));
                }
            }

            await tasks.pruneHandOvers();
        }
    };
}
