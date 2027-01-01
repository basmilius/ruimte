import { forkRefusal, lastSettledTurn, summaryRefusal, recentSubagentMessages, stopOf, subagentTitle } from '@adecore/agents-react/chat';
import { useChats, type ChatState, type ChatThreadInfo, type ChatThreadItem, providersOf } from '@adecore/agents-react/state';
import { effectiveChecks, findItem } from '@adecore/plan';
import {
    ActionRefusal,
    answerConfirmation,
    answeredQuestions,
    approvalConfirmation,
    waitingRequestsOf,
    type ActionCall,
    type ActionHandlers,
    type ActionOutput
} from '@ruimte/actions';
import {
    AgentStatusSchema,
    ChatBackgroundTaskSchema,
    CHAT_FORK_TITLE_MAX,
    clipText,
    RuntimeModeSchema,
    type AgentKind,
    type ChatForkResult,
    type ChatQuestionItem,
    type ChatUnknownItem,
    type ModelSelection,
    type Plan,
    type PlanPersonOp,
    type ProviderInfo,
    type ReadRequestMap,
    type RequestType
} from '@ruimte/contracts';
import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import { asksFirst } from '@/actions/developer-actions';
import { projectAgents } from '@/actions/inspection-actions';
import { chatClientOfNode, loadedChatClientOf, sessionClientOfNode } from '@/actions/node-machine';
import { connectedTo, refusing, type Requester } from '@/actions/refusal';
import { plural } from '@/actions/words';
import { agentsEndedWith } from '@/agents/end-children';
import { screenOf } from '@/clients/terminal/registry';
import { useComputer } from '@/computer/computer';
import { PlanClient } from '@/plan/plan-client';
import { usePlans } from '@/plan/plans';
import { endpointOfChatId, looseChat } from '@/project/loose-chats';
import { revealForkWhenItLands, showViewWhenItLands } from '@/project/views';
import { chatSinkFor } from '@/state/chats';
import { currentEndpointId } from '@/state/current-endpoint';
import type { DocumentState } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { useSessions, type SessionState } from '@/state/sessions';
import { readNodeHost, updateHost, type NodeHost } from '@/surface/nodes/node-host';
import { knownWord } from '@/transport-api/known-word';
import { fireAndForget, orNull } from '@/transport-api/transport';
import { chatClientFor, machineFor } from '@/workspace/connections';

type Call = ActionCall<void> & { confirmed: boolean };

/* What the chat and terminal actions reach outside the document; a test hands in a fake of each. */
export interface SessionMachine {
    /* The link of the machine the node runs on; without a node, the workspace's. */
    transport(nodeId?: string): Requester | null;
    /* What this window knows of a chat: its status always, its thread only while someone has it open. */
    chat(chatId: string): ChatState | null;
    isOpen(chatId: string): boolean;
    applyInfo(chatId: string, info: ChatThreadInfo): void;
    /* Brings an idle chat outside any project back into the memory of its machine; nothing for any other chat. */
    loadChat(chatId: string): Promise<void>;
    terminal(terminalId: string): SessionState | null;
    /* The lines of a terminal this window has drawn, oldest first; null for one it never drew. */
    screen(terminalId: string): string[] | null;
    /* The CLIs of the machine a chat outside any project runs on; for every other chat and without one, the workspace's. */
    providers(chatId?: string): readonly ProviderInfo[];
    /* Whether the machine named its CLIs yet; until it did, no CLI is known to fork. */
    providersLoaded(chatId: string): boolean;
    providerFixed(chatId: string): boolean;
    /* False when nobody here has the chat open, since only an open chat can be registered again. */
    retarget(chatId: string, provider: AgentKind, selection: ModelSelection): Promise<boolean>;
    /* Newest first, the way the store keeps them. */
    plans(chatId: string): readonly Plan[];
    applyPlan(chatId: string, planId: string, ops: PlanPersonOp[]): Promise<Plan>;
    /* `forked` is the chat the fork was made of. */
    revealFork(result: Pick<ChatForkResult, 'viewId' | 'nodeId'>, forked: string): void;
    /* What a terminal was made to run: its command, or the CLI and the mode of a terminal agent. */
    terminalHost(terminalId: string): Pick<NodeHost, 'command' | 'provider' | 'runtimeMode'> | null;
    /*
     * Ends what is left of a terminal's session and has its body start a fresh one, with the agent
     * session `resume` names going on in it. The body rebuilds its terminal; this only asks for it.
     */
    restartTerminal(terminalId: string, resume: string | null): Promise<void>;
}

function endpointTransport(nodeId?: string): Requester | null {
    return machineFor(nodeId === undefined ? currentEndpointId() : endpointOfChatId(nodeId))?.transport ?? null;
}

function chatProviders(chatId?: string): ReturnType<typeof providersOf> {
    return providersOf((chatId === undefined ? undefined : looseChat(chatId)?.endpointId) ?? currentEndpointId());
}

const livePlans = new PlanClient((endpointId) => machineFor(endpointId)?.transport ?? null);

const LIVE_MACHINE: SessionMachine = {
    transport: endpointTransport,
    chat: (chatId) => useChats.getState().byKey[endpointKey(endpointOfChatId(chatId), chatId)] ?? null,
    isOpen: (chatId) => chatClientFor(endpointOfChatId(chatId))?.isMounted(chatId) ?? false,
    applyInfo: (chatId, info) => chatSinkFor(endpointOfChatId(chatId)).apply(chatId, { type: 'info', info }),
    loadChat: async (chatId) => {
        // A chat of the project may be new to its machine; its missing row says that in words of its own.
        await (looseChat(chatId) === null ? orNull('chat.attach', loadedChatClientOf(chatId)) : loadedChatClientOf(chatId));
    },
    terminal: (terminalId) => useSessions.getState().byKey[endpointKey(endpointOfNodeId(terminalId), terminalId)] ?? null,
    screen: (terminalId) => screenOf(endpointOfNodeId(terminalId), terminalId),
    providers: (chatId) => chatProviders(chatId).providers,
    providersLoaded: (chatId) => chatProviders(chatId).loaded,
    providerFixed: (chatId) => readNodeHost(chatId)?.providerFixed === true,
    retarget: async (chatId, provider, selection) => {
        const chats = chatClientOfNode(chatId);
        if (!chats.isMounted(chatId)) {
            return false;
        }
        // The chat remembers the new CLI, so a reload opens it on the same one.
        updateHost(chatId, { provider });
        await chats.retarget(chatId, provider, selection);
        return true;
    },
    plans: (chatId) => usePlans.getState().byChat[endpointKey(endpointOfChatId(chatId), chatId)] ?? [],
    applyPlan: (chatId, planId, ops) => livePlans.apply(endpointOfChatId(chatId), chatId, planId, ops),
    revealFork: (result, forked) => {
        // It lands beside its original in Chats, which this window does not show, so a reveal would wait for it for good.
        if (looseChat(forked) !== null) {
            return;
        }
        if (result.viewId === result.nodeId) {
            showViewWhenItLands(result.viewId);
        } else {
            revealForkWhenItLands(result.viewId, result.nodeId);
        }
    },
    terminalHost: (terminalId) => readNodeHost(terminalId),
    restartTerminal: async (terminalId, resume) => {
        const sessions = sessionClientOfNode(terminalId);
        // On the node, so it survives a reload; the daemon turns it into the CLI's own resume line.
        if (resume !== null) {
            updateHost(terminalId, { resume });
        }
        // A session already gone on the machine does not matter; the fresh one does.
        await fireAndForget('session.kill', sessions.kill(terminalId));
        useSessions.getState().restart(endpointKey(endpointOfNodeId(terminalId), terminalId));
    }
};

export function sessionTitle(document: StoreApi<DocumentState>, id: string, kind: 'chat' | 'terminal'): string | null {
    return projectAgents(document).find((agent) => agent.id === id && agent.kind === kind)?.name ?? null;
}

/* A chat of this project by its name and, for Voice alone, one outside any project; null for every other id. */
export function chatTitle(document: StoreApi<DocumentState>, chatId: string, call: ActionCall<void> | undefined): string | null {
    return sessionTitle(document, chatId, 'chat') ?? (call?.actor.kind === 'voice' ? (looseChat(chatId)?.name ?? null) : null);
}

const DEFAULT_TERMINAL_LINES = 40;
const MAX_TERMINAL_CHARACTERS = 12_000;
const DEFAULT_SUBAGENT_MESSAGES = 20;
const SUBAGENT_PAGE = 100;

/* The newest lines that fit, so a screen of long lines still reads as its end rather than its start. */
function lastLines(lines: readonly string[], limit: number): { lines: string[]; truncated: boolean } {
    const kept: string[] = [];
    let characters = 0;
    for (const line of lines.slice(-limit).toReversed()) {
        if (characters + line.length > MAX_TERMINAL_CHARACTERS) {
            break;
        }
        kept.unshift(line);
        characters += line.length;
    }
    return { lines: kept, truncated: kept.length < lines.length };
}

const BACKGROUND_TASK_KINDS = ChatBackgroundTaskSchema.shape.kind.options;

// An item of a newer machine has nothing an action could tell of it, so a thread an action reads leaves it out.
function threadOf(row: ChatState): Exclude<ChatThreadItem, ChatUnknownItem>[] {
    return row.order.flatMap((id) => {
        const item = row.structure[id];

        return item === undefined || item.kind === 'unknown' ? [] : [item];
    });
}

/* A word an action answers with; a newer machine's word refuses the action instead of reading as another. */
function machineWord<Word extends string>(known: readonly Word[], word: string, what: string): Word {
    const read = knownWord(known, word);

    if (read === null) {
        throw new ActionRefusal('newer-machine', `The machine reports a ${what} this version of Ruimte does not know (“${word}”). Update Ruimte to read it.`);
    }

    return read;
}

/* What the fresh shell of a restarted terminal runs, which is what Voice asks about first: an agent CLI on a new session is a start. */
function startsAgain(host: Pick<NodeHost, 'command' | 'provider' | 'runtimeMode'> | null, providerName: string | null): string {
    if (host?.provider) {
        return `${providerName ?? host.provider} starts again on a new session${host.runtimeMode ? `, in ${host.runtimeMode} mode` : ''}.`;
    }
    if (host?.command) {
        return `It runs “${host.command}” again.`;
    }
    return 'A fresh shell starts.';
}

/* The node a request is about, which names the machine to ask: the chat, or the session of a terminal. */
function nodeOf(payload: unknown): string | undefined {
    const named = (payload ?? {}) as { chatId?: unknown; sessionId?: unknown };
    const id = named.chatId ?? named.sessionId;
    return typeof id === 'string' ? id : undefined;
}

function chatOf(payload: unknown): string | undefined {
    const { chatId } = (payload ?? {}) as { chatId?: unknown };
    return typeof chatId === 'string' ? chatId : undefined;
}

function quotedList(items: readonly string[]): string {
    return items.length === 0 ? 'none' : items.map((item) => `“${item}”`).join(', ');
}

/*
 * What a person does to a chat or a terminal, as actions: the composer, the prompt cards, the thread's
 * rows, the fork dialog, the plan panel and the processes panel. Each sends the request that surface
 * always sent. A person's own dialogs are the confirmation, so a person runs straight through; Voice
 * is asked first for what stops work or answers for the person.
 */
export function sessionActions(document: StoreApi<DocumentState>, overrides: Partial<SessionMachine> = {}): ActionHandlers<void> {
    const machine: SessionMachine = { ...LIVE_MACHINE, ...overrides };

    const connected = (nodeId?: string): Requester => connectedTo(machine.transport(nodeId));

    const ask = async <Type extends RequestType>(type: Type, payload: ReadRequestMap[Type]['payload']): Promise<ReadRequestMap[Type]['result']> => {
        const nodeId = nodeOf(payload);
        const transport = connected(nodeId);
        const chatId = chatOf(payload);
        if (chatId !== undefined) {
            await refusing(machine.loadChat(chatId));
        }
        return refusing(transport.request(type, payload));
    };

    /*
     * The processes panel shows every session of the machine, so a person may act on one of another
     * project from there. Anyone else names a chat or terminal of this project.
     */
    const named = (id: string, kind: 'chat' | 'terminal', call: Call): string => {
        const title = kind === 'chat' ? chatTitle(document, id, call) : sessionTitle(document, id, kind);
        if (title !== null) {
            return title;
        }
        if (call.actor.kind === 'person') {
            return id;
        }
        throw kind === 'chat'
            ? new ActionRefusal('unknown-chat', `No AI Chat with id “${id}” exists in this project.`)
            : new ActionRefusal('unknown-terminal', `No terminal with id “${id}” exists in this project.`);
    };

    const chatNamed = (chatId: string, call: Call): string => named(chatId, 'chat', call);

    const terminalNamed = (terminalId: string, call: Call): string => named(terminalId, 'terminal', call);

    /* A chat's status reaches this window for every chat the machine runs; without one the machine never said a word about it. */
    const rowOf = (chatId: string, chat: string): ChatState => {
        const row = machine.chat(chatId);
        if (row === null) {
            throw new ActionRefusal('chat-not-loaded', `Ruimte has no status of “${chat}” yet. Open it and try again.`);
        }
        return row;
    };

    /* A thread is only in this window while someone has it open; Voice cannot act on a row it has never seen. */
    const openRowOf = (chatId: string, chat: string): ChatState => {
        const row = rowOf(chatId, chat);
        if (!machine.isOpen(chatId)) {
            throw new ActionRefusal('chat-not-open', `Open “${chat}” first; its thread is only known while it is open.`);
        }
        return row;
    };

    /* A person's queue row names a message that is there; anyone else may name one that already went. */
    const queued = (chatId: string, messageId: string, call: Call) => {
        const chat = chatNamed(chatId, call);
        const message = machine.chat(chatId)?.info.queue?.find((entry) => entry.id === messageId);
        if (!message && call.actor.kind !== 'person') {
            throw new ActionRefusal('not-queued', `No message ${messageId} waits in the queue of “${chat}”.`);
        }
        return { chat, message };
    };

    const planOf = (chatId: string, planId: string | null): Plan => {
        const plans = machine.plans(chatId);
        const plan = planId === null ? plans[0] : plans.find((candidate) => candidate.id === planId);
        if (!plan) {
            throw new ActionRefusal(
                'plan-not-found',
                plans.length === 0 ? 'This chat has no plan.' : `This chat has no plan ${planId}. Its plans are ${quotedList(plans.map((entry) => entry.id))}.`
            );
        }
        return plan;
    };

    const chatOfPlan = (chatId: string | null | undefined, call: Call): string => {
        if (chatId == null) {
            throw new ActionRefusal('missing-chat', 'Name the AI Chat whose plan this is.');
        }
        chatNamed(chatId, call);
        return chatId;
    };

    const planChanged = async (chatId: string, planId: string | null, ops: PlanPersonOp[]): Promise<{ output: ActionOutput<'plan.addNote'> }> => {
        const plan = await machine.applyPlan(chatId, planOf(chatId, planId).id, ops);
        // A person's operations never add a sub-step, so no step loses its state to one.
        return { output: { plan, dropped: [] } };
    };

    return {
        'terminal.read': ({ terminalId, lines }, call) => {
            const terminal = terminalNamed(terminalId, call);
            const screen = machine.screen(terminalId);
            if (screen === null) {
                throw new ActionRefusal('terminal-not-open', `Open “${terminal}” before reading it; this window has not drawn it yet.`);
            }
            return {
                output: {
                    terminalId,
                    terminal,
                    ...lastLines(screen, lines ?? DEFAULT_TERMINAL_LINES),
                    exited: machine.terminal(terminalId)?.exited !== undefined
                }
            };
        },
        'chat.inspect': async ({ chatId }, call) => {
            const chat = chatNamed(chatId, call);
            await refusing(machine.loadChat(chatId));
            const row = rowOf(chatId, chat);
            const { info } = row;
            const open = machine.isOpen(chatId);
            const thread = open ? threadOf(row) : [];
            const working = info.activeTurnId !== null;
            return {
                output: {
                    chatId,
                    chat,
                    provider: info.provider,
                    model: info.selection.model,
                    options: info.selection.options,
                    runtimeMode: machineWord(RuntimeModeSchema.options, info.runtimeMode, 'permission mode'),
                    status: machineWord(AgentStatusSchema.options, info.status, 'status'),
                    working,
                    open,
                    queue: (info.queue ?? []).map((message) => ({ messageId: message.id, text: message.text })),
                    ...waitingRequestsOf(info.requests),
                    subagents: thread.flatMap((item) =>
                        item.kind === 'subagent'
                            ? [{ toolUseId: item.toolUseId, title: subagentTitle(item), status: item.status, stoppable: stopOf(item, working) !== null }]
                            : []
                    ),
                    // A task of a newer machine's kind has no name an action could answer with.
                    tasks: (info.background ?? []).flatMap((task) => {
                        const kind = knownWord(BACKGROUND_TASK_KINDS, task.kind);

                        return kind === null ? [] : [{ taskId: task.id, kind, description: task.description, command: task.command }];
                    }),
                    lastTurnId: open ? lastSettledTurn(row.structure, row.order) : null,
                    forkOf: info.forkOf ? { chatId: info.forkOf.chatId, turnId: info.forkOf.turnId } : null
                }
            };
        },
        'chat.stopTurn': async ({ chatId, subagents }, call) => {
            const chat = chatNamed(chatId, call);
            if (call.actor.kind !== 'person' && !subagents && machine.chat(chatId)?.info.activeTurnId === null) {
                throw new ActionRefusal('not-working', `“${chat}” is not in a turn.`);
            }
            if (asksFirst(call)) {
                const agents = subagents ? await agentsEndedWith(machine.transport(chatId), [chatId]) : 0;
                return {
                    confirmation: {
                        title: `Stop the turn of “${chat}”?`,
                        consequences: [
                            'The turn ends unfinished. What it wrote and changed so far stays, and the agent does not go on with it on its own.',
                            ...(subagents
                                ? [
                                      'The sub-agents of its CLI are marked stopped.',
                                      agents === 0
                                          ? 'It has no agents of its own running.'
                                          : `The ${plural(agents, 'agent')} it opened end as well; their nodes stay with what they did so far.`
                                  ]
                                : [])
                        ]
                    }
                };
            }
            await ask('chat.cancel', { chatId, ...(subagents ? { subagents: true } : {}) });
            return { output: { chatId, chat, subagents } };
        },
        'chat.uiChoice': async (payload, call) => {
            chatNamed(payload.chatId, call);
            return { output: await ask('chat.uiChoice', payload) };
        },
        'chat.unqueue': async ({ chatId, messageId }, call) => {
            const { chat, message } = queued(chatId, messageId, call);
            const taken = await ask('chat.unqueue', { chatId, messageId });
            return { output: { chatId, chat, messageId, text: taken.message?.text ?? message?.text ?? '' } };
        },
        'chat.editQueued': async ({ chatId, messageId, ...edit }, call) => {
            const { chat } = queued(chatId, messageId, call);
            const { message } = await ask('chat.editQueued', { chatId, messageId, ...edit });
            return { output: { chatId, chat, messageId, message } };
        },
        'chat.moveQueued': async ({ chatId, messageId, after }, call) => {
            const { chat } = queued(chatId, messageId, call);
            const { moved } = await ask('chat.moveQueued', { chatId, messageId, after });
            return { output: { chatId, chat, messageId, moved } };
        },
        'chat.stopQueue': async ({ chatId, stops }, call) => {
            const chat = chatNamed(chatId, call);
            await ask('chat.stopQueue', { chatId, stops });
            return { output: { chatId, chat, stops } };
        },
        'chat.sendNow': async ({ chatId, messageId }, call) => {
            const { chat, message } = queued(chatId, messageId, call);
            await ask('chat.sendNow', { chatId, messageId });
            return { output: { chatId, chat, messageId, text: message?.text ?? '' } };
        },
        'chat.compact': async ({ chatId }, call) => {
            const chat = chatNamed(chatId, call);
            if (call.actor.kind !== 'person' && machine.chat(chatId)?.info.activeTurnId != null) {
                throw new ActionRefusal('chat-busy', `“${chat}” is in a turn; compacting waits until it is over.`);
            }
            await ask('chat.compact', { chatId });
            return { output: { chatId, chat } };
        },
        'chat.restart': async ({ chatId }, call) => {
            const chat = chatNamed(chatId, call);
            const info = machine.chat(chatId)?.info;
            if (info !== undefined && info.activeTurnId !== null) {
                throw new ActionRefusal('chat-busy', `“${chat}” is in a turn. Stop it before restarting its agent session.`);
            }
            await ask('chat.restart', { chatId });
            return { output: { chatId, chat } };
        },
        'chat.configure': async ({ chatId, model, option, runtimeMode, resumeAtReset, selection, account }, call) => {
            const chat = chatNamed(chatId, call);
            const { info } = rowOf(chatId, chat);
            let chosen: ModelSelection | undefined = selection ?? undefined;
            if (chosen === undefined && (model !== null || option !== null)) {
                const provider = machine.providers(chatId).find((entry) => entry.kind === info.provider);
                const slug = model ?? info.selection.model;
                const found = provider?.models.find((entry) => entry.slug === slug);
                if (!found) {
                    throw new ActionRefusal(
                        'unknown-model',
                        `${info.provider} has no model “${slug}”. Its models are ${quotedList(provider?.models.map((entry) => entry.slug) ?? [])}.`
                    );
                }
                // Another model has options of its own; the machine fills in their defaults.
                const options: ModelSelection['options'] = slug === info.selection.model ? { ...info.selection.options } : {};
                if (option !== null) {
                    const descriptor = found.options.find((entry) => entry.id === option.id);
                    if (!descriptor) {
                        throw new ActionRefusal(
                            'unknown-option',
                            `${found.name} has no option “${option.id}”. Its options are ${quotedList(found.options.map((entry) => entry.id))}.`
                        );
                    }
                    if (descriptor.type === 'select') {
                        if (!descriptor.choices.some((choice) => choice.id === option.value)) {
                            throw new ActionRefusal(
                                'unknown-choice',
                                `“${option.value}” is no choice of ${descriptor.label}. The choices are ${quotedList(descriptor.choices.map((choice) => choice.id))}.`
                            );
                        }
                        options[descriptor.id] = option.value;
                    } else {
                        if (option.value !== 'true' && option.value !== 'false') {
                            throw new ActionRefusal('unknown-choice', `${descriptor.label} is on or off: pass true or false.`);
                        }
                        options[descriptor.id] = option.value === 'true';
                    }
                }
                chosen = { model: slug, options };
            }
            if (chosen === undefined && runtimeMode == null && resumeAtReset == null && account == null) {
                throw new ActionRefusal('nothing-to-change', 'Name a model or an option to change.');
            }
            const updated = await ask('chat.configure', {
                chatId,
                ...(chosen ? { selection: chosen } : {}),
                ...(runtimeMode == null ? {} : { runtimeMode }),
                ...(resumeAtReset == null ? {} : { resumeAtReset }),
                ...(account == null ? {} : { account })
            });
            machine.applyInfo(chatId, updated);
            return {
                output: {
                    chatId,
                    chat,
                    provider: updated.provider,
                    model: updated.selection.model,
                    options: updated.selection.options,
                    runtimeMode: machineWord(RuntimeModeSchema.options, updated.runtimeMode, 'permission mode')
                }
            };
        },
        'chat.setProvider': async ({ chatId, provider, model, selection }, call) => {
            const chat = chatNamed(chatId, call);
            const { info } = rowOf(chatId, chat);
            if (info.provider === provider) {
                throw new ActionRefusal('same-provider', `“${chat}” already runs ${provider}.`);
            }
            // The CLI holds the thread once it spoke, and a chat opened for a named CLI was never going to change.
            if (info.agentSessionId !== null || info.usage.turns > 0 || machine.providerFixed(chatId)) {
                throw new ActionRefusal('provider-fixed', `“${chat}” keeps its CLI; fork it to go on with another.`);
            }
            const target = machine.providers(chatId).find((entry) => entry.kind === provider && entry.installed && entry.capabilities.chat);
            if (!target) {
                throw new ActionRefusal('unavailable-provider', `${provider} is not installed for chats on this machine.`);
            }
            let chosen = selection ?? null;
            if (chosen === null) {
                const slug = model ?? target.models.find((entry) => entry.isDefault)?.slug ?? target.models[0]?.slug;
                if (slug === undefined || !target.models.some((entry) => entry.slug === slug)) {
                    throw new ActionRefusal(
                        'unknown-model',
                        `${target.name} has no model “${slug ?? ''}”. Its models are ${quotedList(target.models.map((entry) => entry.slug))}.`
                    );
                }
                chosen = { model: slug, options: {} };
            }
            if (!(await refusing(machine.retarget(chatId, provider, chosen)))) {
                throw new ActionRefusal('chat-not-open', `Open “${chat}” before switching its CLI.`);
            }
            return { output: { chatId, chat, provider } };
        },
        'chat.fork': async ({ chatId, turnId, title, branch, asView, filesAfterTurn, provider, selection, account }, call) => {
            const chat = chatNamed(chatId, call);
            const row = machine.chat(chatId);
            const turn = turnId ?? (row === null ? null : lastSettledTurn(row.structure, row.order));
            if (turn === null) {
                throw new ActionRefusal('no-turn', `“${chat}” has no finished turn to fork after that this window knows of. Open it and try again.`);
            }
            if (call.actor.kind !== 'person') {
                const refusal = forkRefusal(row?.info ?? null, row?.structure[turn], {
                    providers: machine.providers(chatId),
                    loaded: machine.providersLoaded(chatId)
                });
                if (refusal !== null) {
                    throw new ActionRefusal('cannot-fork', refusal);
                }
            }
            const named = title ?? clipText(i18next.t('shell:fork.copyTitle', { title: chat }), CHAT_FORK_TITLE_MAX);
            if (branch != null && asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Fork “${chat}” into a worktree on ${branch}?`,
                        consequences: [
                            `A git worktree on the new branch ${branch} is made for “${named}”. Nothing removes it on its own.`,
                            'The fork goes on with the conversation up to that turn; the original stays as it is.'
                        ]
                    }
                };
            }
            const result = await ask('chat.fork', {
                chatId,
                turnId: turn,
                title: named,
                ...(asView === true ? { asView: true } : {}),
                ...(branch == null ? {} : { worktree: { branch }, ...(filesAfterTurn === true ? { filesAfterTurn: true } : {}) }),
                ...(provider == null ? {} : { provider }),
                ...(selection == null ? {} : { selection }),
                ...(account == null ? {} : { account })
            });
            machine.revealFork(result, chatId);
            return { output: { chatId: result.nodeId, nodeId: result.nodeId, viewId: result.viewId, chat: named, branch: result.worktree?.branch ?? null } };
        },
        'chat.continueOn': async ({ chatId, account }, call) => {
            const chat = chatNamed(chatId, call);
            const result = await ask('chat.continueOn', { chatId, account });
            if (result.fork !== undefined) {
                machine.revealFork(result.fork, chatId);
            }
            return { output: { chatId: result.chatId, chat, forked: result.fork !== undefined } };
        },
        'chat.summarize': async ({ chatId }, call) => {
            const chat = chatNamed(chatId, call);
            const { info } = rowOf(chatId, chat);
            if (!info.forkOf) {
                throw new ActionRefusal('not-a-fork', `“${chat}” is not a fork, so it has no original to write to.`);
            }
            const original = chatTitle(document, info.forkOf.chatId, call);
            if (call.actor.kind !== 'person') {
                const refusal = summaryRefusal({ busy: info.activeTurnId !== null, originalPresent: original !== null });
                if (refusal !== null) {
                    throw new ActionRefusal('cannot-summarize', refusal);
                }
            }
            const { turnId } = await ask('chat.summarize', { chatId });
            return { output: { chatId, chat, turnId, original: original ?? info.forkOf.chatId } };
        },
        'chat.turnDiff': async ({ chatId, turnId }, call) => {
            chatNamed(chatId, call);
            const { diff } = await ask('chat.turnDiff', { chatId, turnId });
            return { output: { chatId, turnId, diff } };
        },
        'chat.readSubagent': async ({ chatId, toolUseId, limit }, call) => {
            chatNamed(chatId, call);
            // No watch flag: a person reading the same sub-agent keeps being told as before.
            const page = await ask('chat.subagent', { chatId, toolUseId, limit: SUBAGENT_PAGE });
            return { output: { chatId, toolUseId, live: page.live, ...recentSubagentMessages(page.items, limit ?? DEFAULT_SUBAGENT_MESSAGES) } };
        },
        'chat.stopSubagent': async ({ chatId, toolUseId }, call) => {
            const chat = chatNamed(chatId, call);
            const row = call.actor.kind === 'person' ? machine.chat(chatId) : openRowOf(chatId, chat);
            const item = row === null ? undefined : threadOf(row).find((candidate) => candidate.kind === 'subagent' && candidate.toolUseId === toolUseId);
            const subagent = item?.kind === 'subagent' ? subagentTitle(item) : toolUseId;
            if (call.actor.kind !== 'person') {
                const stop = item?.kind === 'subagent' ? stopOf(item, row?.info.activeTurnId != null) : null;
                if (stop === null) {
                    throw new ActionRefusal(
                        'not-stoppable',
                        item
                            ? `“${subagent}” cannot be stopped now: it is not running, or it belongs to the turn that runs.`
                            : `“${chat}” has no sub-agent ${toolUseId}.`
                    );
                }
                if (asksFirst(call)) {
                    const agents =
                        stop === 'task' && item?.kind === 'subagent' && item.childId !== undefined
                            ? await agentsEndedWith(machine.transport(item.childId), [item.childId])
                            : 0;
                    return {
                        confirmation: {
                            title: `Stop “${subagent}”?`,
                            consequences:
                                stop === 'task'
                                    ? [
                                          'The agent working on this task ends unfinished and the task is cancelled, without waking the chat that gave it. Its node stays with what it did so far.',
                                          ...(agents === 0 ? [] : [`The ${plural(agents, 'agent')} it opened end as well.`])
                                      ]
                                    : stop === 'native'
                                      ? ["The sub-agent ends unfinished; the chat's turn carries on without its result."]
                                      : ['It is marked stopped. The turn that ran it is already over, so nothing more is lost.']
                        }
                    };
                }
            }
            await ask('chat.stopSubagent', { chatId, toolUseId });
            return { output: { chatId, chat, toolUseId, subagent } };
        },
        'chat.stopTask': async ({ chatId, taskId }, call) => {
            const chat = chatNamed(chatId, call);
            const task = machine.chat(chatId)?.info.background?.find((entry) => entry.id === taskId);
            const named = task?.description || task?.command || taskId;
            if (call.actor.kind !== 'person' && !task) {
                throw new ActionRefusal('unknown-task', `“${chat}” runs no background task ${taskId}.`);
            }
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Stop the background ${task?.kind === 'monitor' ? 'monitor' : 'command'} “${named}” of “${chat}”?`,
                        consequences: ['It ends now, unfinished. Whatever it would still have done or reported is lost.']
                    }
                };
            }
            await ask('chat.stopTask', { chatId, taskId });
            return { output: { chatId, chat, taskId, task: named } };
        },
        'chat.goal': async ({ chatId, change }, call) => {
            const chat = chatNamed(chatId, call);
            const goal = machine.chat(chatId)?.info.goal;
            if (call.actor.kind !== 'person' && goal === undefined) {
                throw new ActionRefusal('goal-not-found', `“${chat}” has no goal.`);
            }
            const objective = goal?.objective ?? '';
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `${change === 'pause' ? 'Pause' : change === 'resume' ? 'Resume' : 'Clear'} the goal of “${chat}”?`,
                        consequences: [
                            change === 'resume'
                                ? 'The agent works toward it again, turn after turn, until it is met.'
                                : change === 'pause'
                                  ? 'The agent finishes the turn it runs and opens no further turn toward the goal.'
                                  : 'The goal is gone; the agent opens no further turn toward it.'
                        ]
                    }
                };
            }
            await ask('chat.goal', { chatId, action: change });
            return { output: { chatId, chat, change, objective } };
        },
        'chat.answer': async ({ chatId, requestId, answers }, call) => {
            const chat = chatNamed(chatId, call);
            const given = new Map(answers.map((entry) => [entry.questionId, entry.answer]));
            if (call.actor.kind !== 'person') {
                const questions = answeredQuestions(chat, requestId, rowOf(chatId, chat).info.requests, given);
                if (asksFirst(call)) {
                    return { confirmation: answerConfirmation(chat, questions, given) };
                }
            }
            await ask('chat.answer', { chatId, requestId, answers: Object.fromEntries(given) });
            return { output: { chatId, chat, requestId } };
        },
        'chat.dismissQuestion': async ({ chatId, itemId }, call) => {
            const chat = chatNamed(chatId, call);
            if (call.actor.kind !== 'person') {
                const item = threadOf(openRowOf(chatId, chat)).find(
                    (candidate): candidate is ChatQuestionItem => candidate.kind === 'question' && candidate.state === 'pending' && candidate.id === itemId
                );
                if (item === undefined) {
                    throw new ActionRefusal('unknown-question', `No question ${itemId} of “${chat}” waits for an answer.`);
                }
                if (item.async !== true) {
                    throw new ActionRefusal('not-optional', 'This question holds the agent up until it is answered, so it cannot be dismissed.');
                }
                if (asksFirst(call)) {
                    return {
                        confirmation: {
                            title: `Leave the question of “${chat}” unanswered?`,
                            consequences: [
                                ...item.questions.map((question) => `“${question.question}” stays unanswered.`),
                                'The agent is not told and goes on as it was.'
                            ]
                        }
                    };
                }
            }
            await ask('chat.dismiss', { chatId, itemId });
            return { output: { chatId, chat, itemId } };
        },
        'chat.approve': async ({ chatId, requestId, decision, message }, call) => {
            const chat = chatNamed(chatId, call);
            if (call.actor.kind !== 'person') {
                const confirmation = approvalConfirmation(chat, requestId, rowOf(chatId, chat).info.requests, decision);
                if (confirmation !== null && asksFirst(call)) {
                    return { confirmation };
                }
            }
            await ask('chat.approve', { chatId, requestId, decision, ...(message == null ? {} : { message }) });
            return { output: { chatId, chat, requestId } };
        },
        'computer.answerApproval': async ({ requestId, choice }) => {
            // Gone already is an answer, not a failure: the machine says `accepted: false` when another client was first or the card ran out.
            // The card is the machine's whose list holds it, which is not this project's machine for an agent on another.
            const holder = Object.entries(useComputer.getState().approvals).find(([, cards]) => cards.some((card) => card.requestId === requestId))?.[0];
            const transport = holder === undefined ? connected() : (machineFor(holder)?.transport ?? connected());
            const { accepted } = await refusing(transport.request('computer.answer', { requestId, choice }));
            return { output: { requestId, accepted } };
        },
        'terminal.stop': async ({ terminalId }, call) => {
            const terminal = terminalNamed(terminalId, call);
            const state = machine.terminal(terminalId);
            if (call.actor.kind !== 'person' && state?.exited !== undefined) {
                throw new ActionRefusal('not-running', `The shell of “${terminal}” has already ended.`);
            }
            if (asksFirst(call)) {
                const agents = await agentsEndedWith(machine.transport(terminalId), [terminalId]);
                return {
                    confirmation: {
                        title: `Stop the session of “${terminal}”?`,
                        consequences: [
                            state?.agent?.live === true
                                ? 'The shell and the agent working in it end now, unfinished.'
                                : 'The shell and everything running in it end now, unfinished.',
                            'Its scrollback and the agent session it could resume from are removed. The node stays and offers a restart.',
                            ...(agents === 0 ? [] : [`The ${plural(agents, 'agent')} it opened end as well; their nodes stay with what they did so far.`])
                        ]
                    }
                };
            }
            // Straight to the machine: the session client's kill forgets the node, which then never hears that its shell ended.
            await ask('session.kill', { sessionId: terminalId });
            return { output: { terminalId, terminal } };
        },
        'terminal.resumeAgent': async ({ terminalId }, call) => {
            const terminal = terminalNamed(terminalId, call);
            const state = machine.terminal(terminalId);
            if (state?.exited === undefined) {
                await ask('agent.resume', { sessionId: terminalId });
                return { output: { terminalId, terminal } };
            }
            // The CLI went down with the shell without its hooks reporting an end, so its session is still there to go on with.
            if (state.agent?.status !== 'exited') {
                throw new ActionRefusal('nothing-to-resume', `No agent session of “${terminal}” is left to resume; terminal.restart starts a fresh shell.`);
            }
            await machine.restartTerminal(terminalId, state.agent.agentSessionId);
            return { output: { terminalId, terminal } };
        },
        'terminal.restart': async ({ terminalId }, call) => {
            const terminal = terminalNamed(terminalId, call);
            const state = machine.terminal(terminalId);
            if (state === null) {
                throw new ActionRefusal('terminal-not-open', `Open “${terminal}” before restarting it; this window has not drawn it yet.`);
            }
            if (state.exited === undefined) {
                throw new ActionRefusal('still-running', `The shell of “${terminal}” still runs; only an ended shell starts over.`);
            }
            if (asksFirst(call)) {
                const launch = machine.terminalHost(terminalId);
                const providerName = machine.providers().find((provider) => provider.kind === launch?.provider)?.name ?? null;
                return {
                    confirmation: {
                        title: `Restart “${terminal}”?`,
                        consequences: [startsAgain(launch, providerName), 'The scrollback of the ended shell is gone.']
                    }
                };
            }
            await machine.restartTerminal(terminalId, null);
            return { output: { terminalId, terminal } };
        },
        'plan.list': ({ chatId }, call) => ({ output: { plans: machine.plans(chatOfPlan(chatId, call)).toReversed() } }),
        'plan.read': ({ chatId, planId }, call) => {
            const chat = chatOfPlan(chatId, call);
            const plans = machine.plans(chat);
            if (plans.length === 0) {
                return { output: { plan: null, others: [] } };
            }
            const plan = planOf(chat, planId);
            return { output: { plan, others: plans.filter((other) => other.id !== plan.id).toReversed() } };
        },
        'plan.setStepState': async ({ chatId, planId, stepIds, state, note }, call) => {
            const chat = chatOfPlan(chatId, call);
            const plan = planOf(chat, planId);
            if (call.actor.kind !== 'person') {
                // Voice speaks for the user, but a step the plan leaves to the user alone waits for their own hand.
                for (const stepId of stepIds) {
                    const step = findItem(plan, stepId);
                    if (step?.type === 'step' && effectiveChecks(plan, step) === 'person') {
                        throw new ActionRefusal('person-only', `Only the user checks “${step.title}”; they tick it in the plan panel.`);
                    }
                }
            }
            return planChanged(chat, plan.id, [{ op: 'set', ids: stepIds, state, ...(note == null ? {} : { note }) }]);
        },
        'plan.addNote': ({ chatId, planId, stepId, text }, call) => {
            const chat = chatOfPlan(chatId, call);
            return planChanged(chat, planId, [{ op: 'note', id: stepId, text }]);
        },
        'plan.unlock': ({ chatId, planId, stepIds }, call) => planChanged(chatOfPlan(chatId, call), planId, [{ op: 'unlock', ids: stepIds ?? 'all' }])
    };
}
