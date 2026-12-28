import { CodedError } from '@adecore/agents';
import type { ChatCore } from '@adecore/agents/chat';
import { chatHandlers, type AgentHandler } from '@adecore/agents/host';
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
    ChatSummarizeResult
} from '@ruimte/contracts';
import type { Area } from '../area.ts';
import type { Dispatcher } from '../dispatcher.ts';
import type { Home } from '../home/home.ts';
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
    forks: ChatForkHandlers;
    moves: ChatMoveHandlers;
    machineOf: MachineOfNode;
    /* The chats of hidden agents that are only on disk, which the core does not list. */
    storedHidden(): Promise<ChatInfo[]>;
    /* Whether another machine's task still has this chat to start, which only the daemon may do: a window would start it in the wrong folder. */
    starting(chatId: string): boolean;
    /* The Home chat, whose agent works on the page of the device a message came from. */
    home: Pick<Home, 'sentFrom' | 'editedFrom' | 'withdrawn'>;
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
    { manager, providers, beforeKill, stopNode, forks, moves, machineOf, storedHidden, starting, home }: ChatDeps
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
        'chat.send': (payload, clientId) => home.sentFrom(clientId, payload.chatId, payload.text, async () => await shared['chat.send'](payload, clientId)),
        'chat.uiChoice': (payload, clientId) => home.sentFrom(clientId, payload.chatId, null, async () => await shared['chat.uiChoice'](payload, clientId)),
        'chat.editQueued': async (payload, clientId) => {
            const answer = await shared['chat.editQueued'](payload, clientId);

            if (answer.message?.turnId !== undefined) {
                home.editedFrom(clientId, answer.message.turnId, answer.message.text);
            }

            return answer;
        },
        'chat.unqueue': async (payload, clientId) => {
            const answer = await shared['chat.unqueue'](payload, clientId);

            if (answer.message?.turnId !== undefined) {
                home.withdrawn(answer.message.turnId);
            }

            return answer;
        },
        'chat.create': unlessBound(unlessStarting(shared['chat.create'], () => true)),
        'chat.attach': unlessBound(unlessStarting(shared['chat.attach'], (payload) => payload.create !== undefined)),
        'chat.toolOutput': unlessBound(shared['chat.toolOutput']),
        'chat.backgroundOutput': unlessBound(shared['chat.backgroundOutput'])
    });

    dispatcher.register('chat.stopSubagent', async (payload) => {
        await manager.stopSubagent(payload.chatId, payload.toolUseId, stopNode);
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
