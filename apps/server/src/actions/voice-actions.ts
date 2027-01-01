import { ToolRefusal } from '@adecore/agents/context';
import {
    answeredQuestions,
    approvalConfirmation,
    cardAnswerConfirmation,
    MAX_PROMPT_LENGTH,
    waitingRequestsOf,
    type ActionHandlers,
    type ActionInput
} from '@ruimte/actions';
import { isChatNode, type ChatItem, type ProjectContent } from '@ruimte/contracts';
import {
    agentTarget,
    currentTargets,
    looseChatTarget,
    matchAgent,
    matchName,
    namedTargets,
    nodeTarget,
    viewTarget,
    type VoiceTarget,
    type VoiceTargets
} from '@ruimte/voice';
import { type AgentHost } from '../agent-calls/host.ts';
import { hostService, noVoiceProject, type ServerActionContext, type VoiceCaller, type VoiceOpenProject } from './context.ts';
import { agentReading } from './voice-agent-reading.ts';
import { chatExcerpt } from './voice-chat-excerpt.ts';
import {
    openableViews,
    projectAgents,
    projectChat,
    readLooseChats,
    visibleCanvas,
    type VoiceAgentPlace,
    type VoiceLooseChats
} from './voice-project-reading.ts';

const DEFAULT_READ = 20;

/* Only Voice reaches these handlers: an agent reads a chat through its lines, with the rules of `context.read`. */
function voiceOf(context: ServerActionContext): VoiceCaller {
    if (context.voice === undefined) {
        throw new ToolRefusal('forbidden-action', 'Only Voice reads a project this way');
    }
    return context.voice;
}

/* The project the session works in now, whatever project or place the model names. */
function sessionProjectId(voice: VoiceCaller): string {
    if (voice.projectId === null) {
        throw noVoiceProject();
    }

    return voice.projectId;
}

async function sessionProject(context: ServerActionContext): Promise<{ projectId: string; content: ProjectContent }> {
    const projectId = sessionProjectId(voiceOf(context));
    return { projectId, content: await context.host.projects.read(projectId) };
}

async function looseChatsOf(context: ServerActionContext): Promise<VoiceLooseChats | null> {
    const voice = voiceOf(context);

    return readLooseChats(context.host, await voice.projects.chats(), voice.projectId);
}

interface SessionChat extends VoiceAgentPlace {
    project: string;
    /* Outside any project, so it cannot be opened without leaving the current one. */
    loose: boolean;
}

/*
 * Refused before anything is read: a chat on another machine has nothing here but the shell it left.
 * Voice reaches the project its session works in now and the chats outside any project, whatever id the
 * model names. The words are for the model of a voice and name no agent tool or flag.
 */
async function chatOfSession(context: ServerActionContext, chatId: string): Promise<SessionChat> {
    const voice = voiceOf(context);
    const { host } = context;
    if (host.projects.machineOfNode(chatId) !== null) {
        throw new ToolRefusal('remote-target', 'That chat runs on another machine; Voice reaches only the chats of this one');
    }
    const { projectId } = voice;
    const content = projectId !== null && host.projects.locate(chatId)?.projectId === projectId ? await host.projects.read(projectId) : null;
    const chat = content === null ? null : projectChat(content, chatId);
    if (projectId !== null && content !== null && chat !== null) {
        return { ...chat, project: content.name ?? projectId, loose: false };
    }
    const outside = await looseChatsOf(context);
    const loose = outside?.chats.find((candidate) => candidate.id === chatId);
    if (outside && loose) {
        return { ...loose, project: outside.project.name, loose: true };
    }
    // Without a project the way out is to pick one, which the refusal of every other action says too.
    sessionProjectId(voice);
    throw new ToolRefusal('not-in-project', 'That id is no AI Chat of the project Voice works in or outside any project; resolve the chat by its name first');
}

/*
 * The chat `chat.inspect` reads: Voice's as above, and for an extension a chat of the project its call came from and
 * no other, on this machine. Only that one action is open to an extension, so nothing else here asks this way.
 */
async function inspectedChat(context: ServerActionContext, chatId: string): Promise<VoiceAgentPlace & { project: string }> {
    if (context.extension !== true) {
        return chatOfSession(context, chatId);
    }

    const { host, place } = context;
    const located = host.projects.machineOfNode(chatId) === null ? host.projects.locate(chatId) : null;
    const content = located?.projectId === place.projectId ? await host.projects.read(place.projectId) : null;
    const chat = content === null ? null : projectChat(content, chatId);

    if (content === null || chat === null) {
        throw new ToolRefusal('not-found', `${chatId} is no chat of this project on this machine`);
    }

    return { ...chat, project: content.name ?? place.projectId };
}

function projectTarget(project: VoiceOpenProject, voice: VoiceCaller): VoiceTarget {
    return {
        id: project.projectId,
        name: project.name,
        kind: 'project',
        viewId: null,
        view: null,
        endpointId: voice.projects.machine.id,
        machine: voice.projects.machine.label
    };
}

async function resolveProject(context: ServerActionContext, names: readonly string[] | null): Promise<VoiceTargets> {
    const voice = voiceOf(context);
    const projects = (await voice.projects.open()).map((project) => projectTarget(project, voice));
    if (names === null) {
        return currentTargets(
            'project',
            projects.filter((project) => project.id === voice.projectId)
        );
    }
    return namedTargets('project', names, (name) => matchName(name, projects));
}

/* A phone has no selection and the machine does not see its screen, so whatever a window would read off either is asked for by name. */
function needsName(what: string): ToolRefusal {
    return new ToolRefusal('needs-window', `A phone has no selection or view of the screen, so name the ${what}`);
}

/* An AI Chat or an agent by name, in the current project when there is one and among the chats outside any project. */
async function resolveAgent(context: ServerActionContext, target: 'chat' | 'agent', names: readonly string[] | null): Promise<VoiceTargets> {
    if (names === null) {
        throw needsName(target === 'chat' ? 'AI Chat' : 'agent');
    }

    const voice = voiceOf(context);
    const { id: endpointId, label: machine } = voice.projects.machine;
    const outside = await looseChatsOf(context);

    if (outside === null) {
        sessionProjectId(voice);
    }

    const content = voice.projectId === null ? null : await context.host.projects.read(voice.projectId);
    const agents = (content === null ? [] : projectAgents(content)).filter((agent) => target === 'agent' || agent.kind === 'chat').map(agentTarget);
    const loose = (outside?.chats ?? []).map(({ id, name }) =>
        looseChatTarget({ id, name, projectId: outside!.project.projectId, project: outside!.project.name, endpointId, machine })
    );

    return namedTargets(target, names, (name) => matchAgent(name, [...agents, ...loose]));
}

type InProject = ActionInput<'target.resolve'> & { target: 'view' | 'node' };

function resolveIn(content: ProjectContent, canvasId: string | null, input: InProject): VoiceTargets {
    const { target, names, nodeKind, scope } = input;
    const canvas = visibleCanvas(content, canvasId);
    if (target === 'view') {
        if (names === null) {
            return currentTargets(target, canvas ? [viewTarget(canvas)] : []);
        }
        const views = openableViews(content).map(viewTarget);
        return namedTargets(target, names, (name) => matchName(name, views));
    }
    if (scope === 'selected' || scope === 'visible' || names === null) {
        throw needsName('node');
    }
    if (canvas === null) {
        throw new ToolRefusal('no-canvas', 'This project has no canvas, so it has no nodes to name');
    }
    const nodes = canvas.nodes.filter((node) => nodeKind === null || node.kind === nodeKind).map((node) => nodeTarget(node, canvas));
    return namedTargets(target, names, (name) => matchName(name, nodes));
}

/*
 * Where a prompt or a clear goes: a chat the machine has loaded. One outside any project is loaded for it, since
 * an idle one leaves memory and a person would have to leave their project to open it. `also` adds what else the model can do.
 */
async function runningPrompts(context: ServerActionContext, chat: SessionChat, also = ''): Promise<NonNullable<AgentHost['chatPrompts']>> {
    const prompts = context.host.chatPrompts;
    if (prompts === undefined || !(prompts.running(chat.id) || (chat.loose && (await prompts.load(chat.id))))) {
        throw new ToolRefusal('chat-not-running', `“${chat.name}” does not run on the machine now. Opening it in Ruimte starts it again${also}`);
    }

    return prompts;
}

function lastSettledTurn(items: readonly ChatItem[]): string | null {
    return items.findLast((item) => item.kind === 'turn' && item.state !== 'running')?.id ?? null;
}

/* The daemon's handlers of actions that only Voice runs here, in the same registry the agents' tools go through. */
export const voiceActions: ActionHandlers<ServerActionContext> = {
    'chat.read': async ({ chatId, limit }, { context }) => {
        const chat = await chatOfSession(context, chatId);
        const items = await hostService(context, 'chatThreads', 'no-chats', 'This machine reads no chats').items(chatId);
        if (items === null) {
            // A chat node nobody ever opened has no thread yet, which is an empty one and not an error.
            return { output: { chatId, chat: chat.name, messages: [], truncated: false } };
        }
        return { output: { chatId, chat: chat.name, ...chatExcerpt(items, limit ?? DEFAULT_READ) } };
    },
    'chat.send': async ({ chatId, prompt, delivery }, { context }) => {
        const voice = voiceOf(context);
        const chat = await chatOfSession(context, chatId);
        const prompts = await runningPrompts(context, chat, ', or agent.start starts a new AI Chat with this prompt');
        const text = prompt.trim();
        if (text === '') {
            throw new ToolRefusal('empty-prompt', 'The prompt is empty');
        }
        if (text.length > MAX_PROMPT_LENGTH) {
            throw new ToolRefusal('prompt-too-long', `The prompt is ${text.length} characters and Voice sends at most ${MAX_PROMPT_LENGTH}`);
        }
        // Taken before the prompt goes out, so even a turn that ends before the send answers is the one told.
        const ticket = voice.follow.expectPrompt(chatId, { chat: chat.name, project: chat.project });
        try {
            const sent = await prompts.send(chatId, text, delivery ?? undefined);
            ticket.bind(sent.turnId);
            return { output: { chatId, chat: chat.name, queued: sent.queued, turnId: sent.turnId } };
        } catch (e) {
            ticket.drop();
            throw e;
        }
    },
    'chat.clear': async ({ chatId }, { context, confirmed }) => {
        const voice = voiceOf(context);
        // Checked again when the person answers, since the registry runs a confirmed action through this handler anew.
        const chat = await chatOfSession(context, chatId);
        const prompts = await runningPrompts(context, chat);
        if (!confirmed) {
            return {
                confirmation: {
                    title: `Clear AI Chat “${chat.name}”?`,
                    consequences: [
                        'The conversation history, attachments and plans will be deleted. This cannot be undone.',
                        'Any current turn and queued messages in this chat will be stopped or discarded. The chat itself stays in place.'
                    ]
                }
            };
        }
        await prompts.clear(chatId);
        // A turn Voice followed in this chat is gone with its thread, so nothing of it is told any more.
        voice.follow.cleared(chatId);
        return { output: { chatId, chat: chat.name } };
    },
    'workspace.inspect': async (_input, { context }) => {
        const { projectId, content } = await sessionProject(context);
        const canvas = visibleCanvas(content, context.place.canvasId);
        const nodes = canvas
            ? await Promise.all(
                  canvas.nodes.map(async (node) => {
                      // A design node's own chat runs under the node id, so it reads as any chat.
                      const agent = isChatNode(node)
                          ? await agentReading(context.host, { id: node.id, kind: 'chat' })
                          : node.kind === 'terminal'
                            ? await agentReading(context.host, { id: node.id, kind: 'terminal' })
                            : null;
                      return { id: node.id, title: node.title, kind: node.kind, visible: false, ...(agent === null ? {} : { status: agent.status }) };
                  })
              )
            : [];
        return {
            output: {
                project: content.name ?? projectId,
                revision: await context.host.projects.revision(projectId),
                activeView: canvas ? { id: canvas.id, name: canvas.name, kind: 'canvas' } : null,
                views: openableViews(content).map((view) => ({ id: view.id, name: view.name ?? view.id, kind: view.kind })),
                cells: [],
                canvas: canvas ? { viewId: canvas.id, nodes, selected: [] } : null,
                unknown: ['cells', 'selection', 'visible']
            }
        };
    },
    'target.resolve': async (input, { context }) => {
        const { target } = input;
        if (target === 'project') {
            return { output: await resolveProject(context, input.names) };
        }
        if (target === 'chat' || target === 'agent') {
            return { output: await resolveAgent(context, target, input.names) };
        }
        const { content } = await sessionProject(context);
        return { output: resolveIn(content, context.place.canvasId, { ...input, target }) };
    },
    'chat.inspect': async ({ chatId }, { context }) => {
        const chat = await inspectedChat(context, chatId);
        const info = await context.host.chatThreads?.info?.(chatId);
        if (!info) {
            throw new ToolRefusal('chat-not-started', `“${chat.name}” has not started yet, so there is nothing to inspect`);
        }
        const items = (await context.host.chatThreads?.items(chatId)) ?? [];
        const working = info.activeTurnId !== null;
        return {
            output: {
                chatId,
                chat: chat.name,
                provider: info.provider,
                model: info.selection.model,
                options: info.selection.options,
                runtimeMode: info.runtimeMode,
                status: info.status,
                working,
                // The machine holds every thread whole, open in a window or not.
                open: true,
                queue: (info.queue ?? []).map((message) => ({ messageId: message.id, text: message.text })),
                ...waitingRequestsOf(info.requests),
                // Voice stops nothing on the machine, so none of them is stoppable from here.
                subagents: items.flatMap((item) =>
                    item.kind === 'subagent'
                        ? [{ toolUseId: item.toolUseId, title: item.description || (item.subagentType ?? 'Sub-agent'), status: item.status, stoppable: false }]
                        : []
                ),
                // A background task by its description, never its command: nobody decides on it, and it may hold a secret.
                tasks: (info.background ?? []).map((task) => ({ taskId: task.id, kind: task.kind, description: task.description, command: null })),
                lastTurnId: lastSettledTurn(items),
                forkOf: info.forkOf ? { chatId: info.forkOf.chatId, turnId: info.forkOf.turnId } : null
            }
        };
    },
    'chat.answer': async ({ chatId, requestId, answers }, { context, confirmed }) => {
        const chat = await chatOfSession(context, chatId);
        const prompts = await runningPrompts(context, chat);
        const given = new Map(answers.map((entry) => [entry.questionId, entry.answer]));
        // Checked again once the person confirmed: the question may have been answered on a screen meanwhile.
        const questions = answeredQuestions(chat.name, requestId, (await context.host.chatThreads?.info?.(chatId))?.requests, given);
        if (!confirmed) {
            return { confirmation: cardAnswerConfirmation(chat.name, questions, given) };
        }
        prompts.answer(chatId, requestId, Object.fromEntries(given));
        return { output: { chatId, chat: chat.name, requestId } };
    },
    'chat.approve': async ({ chatId, requestId, decision, message }, { context, confirmed }) => {
        const chat = await chatOfSession(context, chatId);
        const prompts = await runningPrompts(context, chat);
        const confirmation = approvalConfirmation(chat.name, requestId, (await context.host.chatThreads?.info?.(chatId))?.requests, decision);
        if (confirmation !== null && !confirmed) {
            return { confirmation };
        }
        prompts.approve(chatId, requestId, confirmation === null ? 'deny' : 'allow', message ?? undefined);
        return { output: { chatId, chat: chat.name, requestId } };
    },
    'agents.inspect': async (_input, { context }) => {
        const { projectId, content } = await sessionProject(context);
        const outside = await looseChatsOf(context);
        const listed: (VoiceAgentPlace & { projectId?: string })[] = [
            // A chat or a terminal on another machine has nothing here but the shell it left.
            ...projectAgents(content).filter((agent) => context.host.projects.machineOfNode(agent.id) === null),
            // Only the loaded ones: every other one is idle, and its status would cost a read of its whole record.
            ...(outside?.chats ?? [])
                .filter((chat) => context.host.chatPrompts?.running(chat.id) === true)
                .map((chat) => ({ ...chat, view: outside!.project.name, projectId: outside!.project.projectId }))
        ];
        const agents = await Promise.all(
            listed.map(async (agent) => {
                const read = await agentReading(context.host, agent);
                return read === null ? [] : [{ ...agent, ...read, selected: false, toolHistory: agent.kind === 'chat' }];
            })
        );
        return { output: { project: content.name ?? projectId, connected: true, observedAt: Date.now(), agents: agents.flat() } };
    },
    'project.list': async (_input, { context }) => {
        const voice = voiceOf(context);
        const { machine } = voice.projects;
        const projects = (await voice.projects.open()).map((project) => ({
            endpointId: machine.id,
            projectId: project.projectId,
            name: project.name,
            machine: machine.label,
            folder: project.folder,
            recent: false,
            active: project.projectId === voice.projectId,
            available: true
        }));
        return { output: { projects } };
    },
    'project.switch': async ({ endpointId, projectId }, { context }) => {
        const focus = voiceOf(context).projects;
        if (endpointId !== focus.machine.id) {
            throw new ToolRefusal('remote-target', 'Voice works only in the projects of this machine; read project.list for the ids');
        }
        const project = await focus.switchTo(projectId);
        return { output: { project: project.name, endpointId: focus.machine.id, projectId: project.projectId } };
    }
};
