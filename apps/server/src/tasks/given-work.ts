import type { ChatCore } from '@adecore/agents/chat';
import { chatRequests, wakePrompt, type AgentLineageStore } from '@adecore/agents/coordination';
import { taskRowId, type Task } from '@ruimte/contracts';
import type { GivenWork } from '../chat/continue-on.ts';
import type { OutboxEntry, OutboxStore, OutboxWork } from '../outbox/outbox.ts';
import type { HiddenAgentStore } from '../projects/hidden-agents.ts';
import type { HandedTaskStore, HandOver } from './handed-tasks.ts';
import { taskWords } from './words.ts';

interface GivenWorkDeps {
    tasks: HandedTaskStore;
    lineage: Pick<AgentLineageStore, 'descendants' | 'startedBy' | 'endedAt' | 'depthOf' | 'ceilingOf' | 'projectOf' | 'put'>;
    hiddenAgents: Pick<HiddenAgentStore, 'get' | 'put'>;
    outbox: Pick<OutboxStore, 'list' | 'remove'>;
    chats: Pick<ChatCore, 'get' | 'answer' | 'addNote'>;
    /* Brings a stored chat in, and answers whether there is one. */
    load(chatId: string): Promise<boolean>;
    enqueue(projectId: string, target: string, work: OutboxWork, notBefore?: number): Promise<void>;
    titleFor(nodeId: string): string | null;
    /* Whether an agent of a project is a chat and no terminal. */
    isChat(nodeId: string): boolean;
    now(): number;
}

export interface GivenWorkHandOver extends GivenWork {
    /* Takes a hand-over a restart cut short to its end. */
    finish(handOver: HandOver): Promise<void>;
}

/* What the thread of the chat that gave the tasks says about them, once. */
function handedNote(tasks: readonly Task[], title: string): string {
    return tasks.length === 1 ? `The result of the task "${tasks[0]!.title}" goes to ${title}` : `The results of ${tasks.length} tasks go to ${title}`;
}

/* Hands what a chat gave over to the fork that goes on with its work. Every step is safe to run twice, so a restart halfway finishes the same way. */
export function givenWork(deps: GivenWorkDeps): GivenWorkHandOver {
    const { tasks, lineage, hiddenAgents, outbox, chats } = deps;

    const unreadIn = (chatId: string, turnId: string): Task[] => {
        const turn = chats.get(chatId)?.thread.get(turnId);
        const named = turn?.kind === 'turn' ? (turn.taskIds ?? []) : [];

        return tasks.ofParent(chatId).filter((task) => task.status !== 'open' && named.includes(task.id));
    };

    /* With the depth and the ceiling they started with, so an agent may do no more for the fork than it did before. */
    const moveAgent = async (nodeId: string, { fromId, toId }: HandOver): Promise<void> => {
        const hidden = hiddenAgents.get(nodeId);
        const projectId = lineage.projectOf(nodeId);
        const moves: Promise<void>[] = [];

        if (projectId !== null && lineage.startedBy(nodeId) === fromId && lineage.endedAt(nodeId) === null) {
            const ceiling = lineage.ceilingOf(nodeId);
            moves.push(
                lineage.put({ projectId, nodeId, openedBy: toId, depth: lineage.depthOf(nodeId), agent: true, ...(ceiling === null ? {} : { ceiling }) })
            );
        }

        if (hidden?.openedBy === fromId) {
            moves.push(hiddenAgents.put({ ...hidden, openedBy: toId }));
        }

        await Promise.all(moves);
    };

    /* What the original is owed about a task that is the fork's now. */
    const isOwedToFork = (entry: OutboxEntry, { fromId, toId }: HandOver): boolean => {
        if (entry.target !== fromId) {
            return false;
        }

        if (entry.kind === 'wake-parent') {
            return tasks.get(entry.payload.taskId)?.parentId === toId;
        }

        return entry.kind === 'deliver-waiting' && tasks.openFor(entry.payload.childId)?.parentId === toId;
    };

    /* The question of a child that waits, which the agent of the original may have read and the fork's has not. */
    const tellWaiting = async (task: Task, { toId }: HandOver): Promise<void> => {
        if (task.status !== 'open' || task.machine !== undefined) {
            return;
        }

        for (const { requestId } of chatRequests(chats).waiting(task.childId)) {
            const owed = outbox
                .list()
                .some(
                    (entry) =>
                        entry.kind === 'deliver-waiting' &&
                        entry.target === toId &&
                        entry.payload.childId === task.childId &&
                        entry.payload.requestId === requestId
                );

            if (!owed) {
                await deps.enqueue(task.projectId, toId, { kind: 'deliver-waiting', payload: { childId: task.childId, requestId } });
            }
        }
    };

    /* The rows of the tasks stop in the thread of the original, which follows them no more, and one line there says where they went. */
    const tellOriginal = async (handed: readonly Task[], { fromId, toId }: HandOver): Promise<void> => {
        if (handed.length === 0) {
            return;
        }

        await deps.load(fromId);
        const title = deps.titleFor(toId) ?? toId;
        const text = handedNote(handed, title);
        const thread = chats.get(fromId)?.thread;

        if (thread?.find('note', (note) => note.message?.from === toId) == null) {
            await chats.addNote(fromId, 'info', text, { from: toId, title, text });
        }

        const session = chats.get(fromId);

        session?.upsertItems(
            handed.flatMap((task) => {
                const row = session.thread.get(taskRowId(task.id));

                return row?.kind === 'subagent' && row.status === 'running' ? [{ ...row, status: 'failed', stopped: true, finishedAt: deps.now() }] : [];
            })
        );
    };

    const finish = async (handOver: HandOver): Promise<void> => {
        const { toId, taskIds, agentIds } = handOver;
        await Promise.all(agentIds.map((nodeId) => moveAgent(nodeId, handOver)));

        // The new entry first: one too many finds nothing to say, one too few loses a result until the next start.
        for (const entry of outbox.list().filter((owed) => isOwedToFork(owed, handOver))) {
            const { kind, payload } = entry;
            await deps.enqueue(entry.projectId, toId, { kind, payload } as OutboxWork, entry.notBefore);
            await outbox.remove(entry.id);
        }

        const handed = taskIds.flatMap((id) => tasks.get(id) ?? []).filter((task) => task.parentId === toId);

        for (const task of handed) {
            await tellWaiting(task, handOver);
        }

        await tellOriginal(handed, handOver);
        await tasks.settleHandOver(handOver);
    };

    return {
        unread: (chatId, turnId) => {
            const unread = unreadIn(chatId, turnId);

            return unread.length === 0 ? null : { taskIds: unread.map((task) => task.id), text: wakePrompt(unread, taskWords(deps.isChat)) };
        },
        pass: async (fromId, toId, unread) => {
            const taskIds = tasks
                .ofParent(fromId)
                .filter((task) => task.status === 'open' || task.wake === 'pending' || unread.includes(task.id))
                .map((task) => task.id);
            const agentIds = lineage.descendants(fromId).filter((nodeId) => lineage.startedBy(nodeId) === fromId);

            if (taskIds.length > 0 || agentIds.length > 0) {
                await finish(await tasks.handOn({ fromId, toId, taskIds, agentIds }));
            }
        },
        finish
    };
}
