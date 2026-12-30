import { CodedError } from '@adecore/agents';
import type { ChatCore } from '@adecore/agents/chat';
import { chatHandlers, type AgentHandler } from '@adecore/agents/host';
import { HOST_TASK_ORIGIN, taskIdOfRow } from '@ruimte/contracts';
import type {
    ChatContinueOnPayload,
    ChatContinueOnResult,
    ChatForkInfoPayload,
    ChatForkInfoResult,
    ChatForkPayload,
    ChatForkResult,
    ChatHandoffPayload,
    ChatHandoffResult,
    ChatInfo,
    ChatMoveInfoPayload,
    ChatMoveInfoResult,
    ChatMovePayload,
    ChatMoveResult,
    ChatSummarizeResult,
    Task
} from '@ruimte/contracts';
import type { Area } from '../area.ts';
import type { Dispatcher } from '../dispatcher.ts';
import { refuseBoundNode, type MachineOfNode } from '../peer/giver/bound-nodes.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import { registerAgentHandlers } from './agent.ts';
import type { BeforeKill } from './session.ts';

interface ChatForkHandlers {
    fork(payload: ChatForkPayload): Promise<ChatForkResult>;
    info(payload: ChatForkInfoPayload): Promise<ChatForkInfoResult>;
    handoff(payload: ChatHandoffPayload): Promise<ChatHandoffResult>;
    summarize(chatId: string): Promise<ChatSummarizeResult>;
    continueOn(payload: ChatContinueOnPayload): Promise<ChatContinueOnResult>;
}

export interface ChatMoveHandlers {
    info(payload: ChatMoveInfoPayload): Promise<ChatMoveInfoResult>;
    move(payload: ChatMovePayload): Promise<ChatMoveResult>;
}

export interface ChatDeps {
    manager: ChatCore;
    providers: ProviderRegistry;
    beforeKill: BeforeKill;
    stopNode(nodeId: string, reason: string): Promise<void>;
    taskOf(taskId: string): Task | undefined;
    forks: ChatForkHandlers;
    moves: ChatMoveHandlers;
    machineOf: MachineOfNode;
    /* The chats of hidden agents that are only on disk, which the core does not list. */
    storedHidden(): Promise<ChatInfo[]>;
    /* Whether another machine's task still has this chat to start, which only the daemon may do: a window would start it in the wrong folder. */
    starting(chatId: string): boolean;
}

export function chatArea(deps: ChatDeps): Area {
    const { manager } = deps;

    return {
        name: 'chat',
        sources: [manager],
        holders: [manager],
        handlers: (dispatcher) => registerRequests(dispatcher, deps),
        stop: [
            // Before anything is awaited: a `bun --watch` reload restarts the module during the first await, so a turn in flight would otherwise never reach its file.
            { phase: 'halt', label: 'Writing chats at once', run: () => manager.persistAllSync() },
            { phase: 'drain', label: 'Writing chats', run: () => manager.shutdown() }
        ]
    };
}

function registerRequests(
    dispatcher: Dispatcher,
    { manager, providers, beforeKill, stopNode, taskOf, forks, moves, machineOf, storedHidden, starting }: ChatDeps
): void {
    // What the daemon answers differently from a host of chats alone: a task's row stops its node, a stop or a
    // removal first owes the end of the agents a chat opened, and a fork lands on the canvas.
    const {
        'chat.stopSubagent': _stopSubagent,
        'chat.cancel': _cancel,
        'chat.kill': _kill,
        'chat.fork': _fork,
        'chat.forkInfo': _forkInfo,
        'chat.summarize': _summarize,
        'chat.continueOn': _continueOn,
        ...shared
    } = chatHandlers(manager, providers);
    const unlessBound =
        <T extends 'chat.create' | 'chat.attach' | 'chat.toolOutput' | 'chat.backgroundOutput'>(handler: AgentHandler<T>): AgentHandler<T> =>
        (payload, clientId) => {
            refuseBoundNode(machineOf, payload.chatId);
            return handler(payload, clientId);
        };
    // An attach that carries `create` makes the chat as `chat.create` would, so it passes the same guard; one without it only reads.
    const unlessStarting =
        <T extends 'chat.create' | 'chat.attach'>(handler: AgentHandler<T>, creates: (payload: Parameters<AgentHandler<T>>[0]) => boolean): AgentHandler<T> =>
        (payload, clientId) => {
            if (creates(payload) && starting(payload.chatId)) {
                throw new CodedError('peer-task-starting', 'A task from another machine is still starting this chat. Try again in a moment');
            }
            return handler(payload, clientId);
        };
    registerAgentHandlers(dispatcher, {
        ...shared,
        'chat.list': async (payload, clientId) => {
            const stored = await storedHidden();
            const answer = await shared['chat.list'](payload, clientId);
            // One may have loaded while its record was read.
            const listed = new Set(answer.chats.map((info) => info.chatId));

            return { ...answer, chats: [...answer.chats, ...stored.filter((info) => !listed.has(info.chatId))] };
        },
        'chat.create': unlessBound(unlessStarting(shared['chat.create'], () => true)),
        'chat.attach': unlessBound(unlessStarting(shared['chat.attach'], (payload) => payload.create !== undefined)),
        'chat.toolOutput': unlessBound(shared['chat.toolOutput']),
        'chat.backgroundOutput': unlessBound(shared['chat.backgroundOutput'])
    });

    dispatcher.register('chat.stopSubagent', async (payload) => {
        // A fork copies the rows of the tasks its original gave, and such a copy keeps the first child after a handover, so only the task says whose it is and who works on it.
        await manager.stopSubagent(payload.chatId, payload.toolUseId, async (_childId, reason) => {
            const task = taskOf(taskIdOfRow({ id: payload.toolUseId, origin: HOST_TASK_ORIGIN }) ?? '');
            if (task?.parentId !== payload.chatId) {
                throw new CodedError('task-of-other-chat', 'This chat did not give this task. Stop it in the chat that did');
            }
            if (task.status === 'open') {
                if (payload.childId !== undefined && payload.childId !== task.childId) {
                    throw new CodedError('task-handed-over', 'Another agent has this task now, so nothing was stopped');
                }
                await stopNode(task.childId, reason);
            }
        });
        return {};
    });

    dispatcher.register('chat.fork', (payload) => forks.fork(payload));

    dispatcher.register('chat.forkInfo', (payload) => forks.info(payload));

    dispatcher.register('chat.handoff', (payload) => forks.handoff(payload));

    dispatcher.register('chat.summarize', (payload) => forks.summarize(payload.chatId));

    dispatcher.register('chat.continueOn', (payload) => forks.continueOn(payload));

    dispatcher.register('chat.moveInfo', (payload) => moves.info(payload));
    dispatcher.register('chat.move', (payload) => moves.move(payload));

    dispatcher.register('chat.cancel', async (payload) => {
        // Owed on disk before the turn stops, so a restart in between still ends the agents it opened.
        if (payload.subagents === true && manager.get(payload.chatId)) {
            await beforeKill(payload.chatId);
        }
        // A client's Stop is a person's, which is what lets an agent that ignores it lose its process.
        manager.cancel(payload.chatId, payload.subagents === true, true);
        return {};
    });

    dispatcher.register('chat.kill', async (payload) => {
        await beforeKill(payload.chatId);
        await manager.kill(payload.chatId);
        return {};
    });
}
