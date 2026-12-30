import type { ChatSendExtras } from '@adecore/agents-react/chat';
import { recentChatMessages } from '@adecore/agents-react/chat';
import { useChats, providersOf, type ChatThreadItem } from '@adecore/agents-react/state';
import { ACTION_DEFINITIONS, ActionRefusal, ActionRegistry, type ActionCall, type ActionHandler, type ActionHandlers, type ActionName } from '@ruimte/actions';
import type { ProviderInfo } from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { canvasActions } from '@/actions/canvas-actions';
import { chatSearchActions, type ChatSearchMachine } from '@/actions/chat-search-actions';
import { contentActions, type ContentMachine } from '@/actions/content-actions';
import { databaseActions, type DatabaseMachine } from '@/actions/database-actions';
import { asksFirst, developerActions, type DeveloperMachine } from '@/actions/developer-actions';
import { extensionVoiceActions } from '@/actions/extension-actions';
import { filesActions, type FilesMachine } from '@/actions/files-actions';
import { inspectionActions } from '@/actions/inspection-actions';
import { launchActions, type LaunchReach } from '@/actions/launch-actions';
import { layoutActions } from '@/actions/layout-actions';
import { machineActions, type MachineReach } from '@/actions/machine-actions';
import type { WholeSaving } from '@/actions/move-items-actions';
import { chatClientOfNode, sessionClientOfNode } from '@/actions/node-machine';
import { pageActions, type PageMachine } from '@/actions/page-actions';
import { projectActions, type ProjectMachine } from '@/actions/project-actions';
import { refusing } from '@/actions/refusal';
import { resolveTarget } from '@/actions/resolve-target';
import { checkClientRevision } from '@/actions/revision';
import { sessionActions, sessionTitle, type SessionMachine } from '@/actions/session-actions';
import { terminalPrepareActions } from '@/actions/terminal-prepare-actions';
import { viewActions, type ViewImages } from '@/actions/view-actions';
import { designFoldersOnDisk } from '@/design/design-read';
import { liveViewDeletion, type ViewDeletionMachine } from '@/project/view-deletion';
import { currentEndpointId } from '@/state/current-endpoint';
import type { DocumentState } from '@/state/document';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { shownFolderOf, useProject } from '@/state/project';
import { diagramClient, drawingClient, projectClient } from '@/workspace/connections';
import { useWindow } from '@/workspace/window';

/* What a person does about projects themselves, also while the one on screen is on its way out. */
const ABOUT_PROJECTS: ReadonlySet<string> = new Set<ActionName>(['project.close', 'project.create', 'project.delete']);

/* The window lets go of a project after its last save, so an edit made from there would be gone without a word. */
function refusedWhileFrozen(handlers: ActionHandlers<void>): ActionHandlers<void> {
    return Object.fromEntries(
        Object.entries(handlers).map(([name, handler]) => {
            if (ACTION_DEFINITIONS[name as ActionName].effect !== 'shared' || ABOUT_PROJECTS.has(name)) {
                return [name, handler];
            }

            const run: ActionHandler<void, ActionName> = (input, call) => {
                if (useWindow.getState().frozen) {
                    throw new ActionRefusal('project-leaving', 'The project is on its way out of this window. Wait for that and look again.');
                }

                return (handler as ActionHandler<void, ActionName>)(input, call);
            };

            return [name, run];
        })
    );
}

interface ClientActionMachine {
    sendChat(chatId: string, text: string, extras: ChatSendExtras): Promise<{ queued: boolean; turnId?: string }>;
    clearChat(chatId: string, force: boolean): Promise<void>;
    /* The thread of a chat nobody in this window opened, read without attaching to it for good. */
    inspectChat(chatId: string): Promise<{ items: ChatThreadItem[] }>;
    clearTerminal(terminalId: string): void;
    /* The agent CLIs of the machine the project runs on. */
    providers(): readonly ProviderInfo[];
    /* A drawing or diagram keeps what it holds in a file of its own, which the daemon copies. */
    copyViewContent(kind: 'drawing' | 'diagram', from: string, to: string): void;
    /* The folders under `designs/` of the project on disk, as stored paths, so a new design takes a folder of its own. */
    designFolders(): Promise<readonly string[]>;
    viewDeletion: ViewDeletionMachine;
    /* The project file, for a change saved whole or not at all. */
    saving: WholeSaving;
    viewImages: ViewImages;
    developer?: Partial<DeveloperMachine>;
    sessions?: Partial<SessionMachine>;
    content?: Partial<ContentMachine>;
    files?: Partial<FilesMachine>;
    database?: Partial<DatabaseMachine>;
    chatSearch?: Partial<ChatSearchMachine>;
    pages?: Partial<PageMachine>;
    projects?: Partial<ProjectMachine>;
    machine?: Partial<MachineReach>;
    launches?: Partial<LaunchReach>;
}

const LIVE_MACHINE: ClientActionMachine = {
    sendChat: (chatId, text, extras) => chatClientOfNode(chatId).send(chatId, text, extras),
    clearChat: (chatId, force) => chatClientOfNode(chatId).clear(chatId, force),
    inspectChat: (chatId) => chatClientOfNode(chatId).inspect(chatId),
    clearTerminal: (terminalId) => sessionClientOfNode(terminalId).clear(terminalId),
    providers: () => providersOf(currentEndpointId()).providers,
    copyViewContent: (kind, from, to) => void (kind === 'drawing' ? drawingClient.copy(from, to) : diagramClient.copy(from, to)),
    designFolders: () => designFoldersOnDisk(currentEndpointId(), shownFolderOf(useProject.getState().current)),
    viewDeletion: liveViewDeletion,
    saving: projectClient,
    viewImages: projectClient
};

export function createClientActionRegistry(document: StoreApi<DocumentState>, machine: Partial<ClientActionMachine> = {}): ActionRegistry<void> {
    const {
        sendChat,
        clearChat,
        inspectChat,
        clearTerminal,
        providers,
        copyViewContent,
        designFolders,
        viewDeletion,
        saving,
        viewImages,
        developer,
        sessions,
        content,
        files,
        database,
        chatSearch,
        pages,
        projects,
        machine: machineReach,
        launches
    } = {
        ...LIVE_MACHINE,
        ...machine
    };

    const chatTitled = (chatId: string, call?: ActionCall<void>): string => {
        const chat = sessionTitle(document, chatId, 'chat');
        if (!chat) {
            // A person also works in chats no view holds, such as the one of Home.
            if (call?.actor.kind === 'person') {
                return chatId;
            }
            throw new ActionRefusal('unknown-chat', `No AI Chat with id “${chatId}” exists in this project.`);
        }
        return chat;
    };

    const handlers: ActionHandlers<void> = {
        ...terminalPrepareActions(),
        ...extensionVoiceActions(),
        ...inspectionActions(document),
        ...developerActions(document, developer),
        ...sessionActions(document, sessions),
        ...contentActions(document, content),
        ...filesActions(files),
        ...databaseActions(database),
        ...chatSearchActions(chatSearch),
        ...pageActions(document, pages),
        ...projectActions(document, projects),
        ...machineActions(machineReach),
        ...launchActions(launches),
        ...canvasActions(document, { providers, viewDeletion, saving }),
        ...viewActions(document, { providers, viewDeletion, copyViewContent, designFolders, viewImages }),
        ...layoutActions(document),
        'target.resolve': (input) => ({ output: resolveTarget(document, input) }),
        'terminal.clear': ({ terminalId }, { confirmed }) => {
            const terminal = sessionTitle(document, terminalId, 'terminal');
            if (terminal === null) {
                throw new ActionRefusal('unknown-terminal', `No terminal with id “${terminalId}” exists in this project.`);
            }
            if (!confirmed) {
                return {
                    confirmation: {
                        title: `Clear terminal “${terminal}”?`,
                        consequences: ['The screen and its scrollback will be cleared. This cannot be undone.', 'What runs in it keeps running.']
                    }
                };
            }
            clearTerminal(terminalId);
            return { output: { terminalId, terminal } };
        },
        'chat.send': async ({ chatId, prompt, delivery, mentions, skills, chats, quotes, listed, attachments, references }, call) => {
            const chat = chatTitled(chatId, call);
            const text = call.actor.kind === 'person' ? prompt : prompt.trim();
            if (text.trim() === '' && (attachments ?? []).length === 0) {
                throw new ActionRefusal('empty-prompt', 'A message needs text or an attachment.');
            }
            const submitted = await refusing(
                sendChat(chatId, text, {
                    ...(delivery == null ? {} : { delivery }),
                    ...(mentions == null ? {} : { mentions }),
                    ...(skills == null ? {} : { skills }),
                    ...(chats == null ? {} : { chats }),
                    ...(quotes == null ? {} : { quotes }),
                    ...(listed == null ? {} : { listed }),
                    ...(attachments == null ? {} : { attachments }),
                    ...(references == null ? {} : { references })
                })
            );
            return { output: { chatId, chat, ...submitted } };
        },
        'chat.clear': async ({ chatId, force }, call) => {
            const chat = chatTitled(chatId, call);
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Clear AI Chat “${chat}”?`,
                        consequences: [
                            'The conversation history, attachments and plans will be deleted. This cannot be undone.',
                            'Any current turn and queued messages in this chat will be stopped or discarded. The chat itself stays in place.'
                        ]
                    }
                };
            }
            // Anyone but a person already said yes to stopping a turn in the way; a person's composer asks on chat-busy.
            await refusing(clearChat(chatId, call.actor.kind === 'person' ? force === true : true));
            return { output: { chatId, chat } };
        },
        'chat.read': async ({ chatId, limit }) => {
            const chat = chatTitled(chatId);
            const state = useChats.getState().byKey[endpointKey(endpointOfNodeId(chatId), chatId)];
            // A chat nobody opened here has a row too, with its status alone.
            if (state && !state.historyPending) {
                return { output: { chatId, chat, ...recentChatMessages(state.items, state.order, limit ?? 20) } };
            }
            // Voice says the rest of a long answer is a read away, also of a chat on a view nobody opened.
            const { items } = await refusing(inspectChat(chatId));
            const byId = Object.fromEntries(items.map((item) => [item.id, item]));
            return {
                output: {
                    chatId,
                    chat,
                    ...recentChatMessages(
                        byId,
                        items.map((item) => item.id),
                        limit ?? 20
                    )
                }
            };
        }
    };
    return new ActionRegistry<void>(refusedWhileFrozen(handlers), { checkRevision: checkClientRevision });
}
