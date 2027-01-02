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
    ChatGlance,
    ChatHandoffPayload,
    ChatHandoffResult,
    ChatInfo,
    ChatMoveInfoPayload,
    ChatMoveInfoResult,
    ChatMovePayload,
    ChatMoveResult,
    ChatSummarizeResult
} from '@ruimte/contracts';
import type { Area, EventSource } from '../area.ts';
import { lastLineOf } from '../chat/last-line.ts';
import { leanAttach, leanChatEvent, leanHistory } from '../chat/lean-events.ts';
import type { NewChatModeStore } from '../chat/new-chat-mode.ts';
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
    forks: ChatForkHandlers;
    moves: ChatMoveHandlers;
    machineOf: MachineOfNode;
    /* The chats of hidden agents that are only on disk, which the core does not list. */
    storedHidden(): Promise<ChatInfo[]>;
    /* Whether another machine's task still has this chat to start, which only the daemon may do: a window would start it in the wrong folder. */
    starting(chatId: string): boolean;
    /* Whether this client asks for the rest of an output it got the beginning of. */
    readsLeanChats(clientId: string): boolean;
    /* Keeps the mode a client says the person picked for new chats, past its connection. */
    newChatMode: Pick<NewChatModeStore, 'told'>;
}

/* The events of every chat, cut for a client that reads lean ones. A client says so after it is subscribed, so each event asks. */
function chatEvents({ manager, readsLeanChats }: ChatDeps): EventSource {
    return {
        subscribe: (clientId, sink) => manager.subscribe(clientId, (event) => sink(readsLeanChats(clientId) ? leanChatEvent(event) : event))
    };
}

export function chatArea(deps: ChatDeps): Area {
    const { manager } = deps;

    return {
        name: 'chat',
        sources: [chatEvents(deps)],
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
    { manager, providers, beforeKill, stopNode, forks, moves, machineOf, storedHidden, starting, readsLeanChats, newChatMode }: ChatDeps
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
        'chat.setPreferences': (payload, clientId) => {
            newChatMode.told(payload);

            return shared['chat.setPreferences'](payload, clientId);
        },
        'chat.list': async (payload, clientId) => {
            const stored = await storedHidden();
            const answer = await shared['chat.list'](payload, clientId);
            // One may have loaded while its record was read.
            const listed = new Set(answer.chats.map((info) => info.chatId));

            return { ...answer, chats: [...answer.chats, ...stored.filter((info) => !listed.has(info.chatId))] };
        },
        'chat.create': unlessBound(unlessStarting(shared['chat.create'], () => true)),
        'chat.attach': unlessBound(
            unlessStarting(
                async (payload, clientId) => {
                    const result = await shared['chat.attach'](payload, clientId);

                    return readsLeanChats(clientId) ? leanAttach(result) : result;
                },
                (payload) => payload.create !== undefined
            )
        ),
        'chat.history': async (payload, clientId) => {
            const result = await shared['chat.history'](payload, clientId);

            return readsLeanChats(clientId) ? leanHistory(result) : result;
        },
        'chat.toolOutput': unlessBound(shared['chat.toolOutput']),
        'chat.backgroundOutput': unlessBound(shared['chat.backgroundOutput'])
    });

    dispatcher.register('chat.glances', async ({ chatIds }) => {
        const glances: Record<string, ChatGlance> = {};

        // One after another, since a chat that is not in memory is read whole.
        for (const chatId of chatIds) {
            // A record that does not read costs its own chat, never the answer.
            const chat = await manager.readChat(chatId).catch(() => null);

            if (chat !== null) {
                glances[chatId] = { startedAt: chat.info.createdAt, line: lastLineOf(chat.items) };
            }
        }

        return { glances };
    });

    dispatcher.register('chat.stopSubagent', async (payload) => {
        await manager.stopSubagent(payload.chatId, payload.toolUseId, async (childId, reason) => {
            if (payload.childId !== undefined && payload.childId !== childId) {
                throw new CodedError('task-handed-over', 'Another agent has this task now, so nothing was stopped');
            }

            await stopNode(childId, reason);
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
