import { type AgentMark, configureChatStorage, type ChatActions, type ChatHostLayer } from '@adecore/agents-react';
import { useChats } from '@adecore/agents-react/state';
import { messageOf } from '@adecore/ui';
import { type AgentKind, CHAT_MODEL_MAX_BYTES } from '@ruimte/contracts';
import i18next from 'i18next';
import { createElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import { PERSON_PROMPT_CLIENTS } from '@/action-port/person-actions';
import { askBeforeStoppingSubagents, askBeforeStoppingTask } from '@/agents/end-children';
import { FEATURED_ACCENTS, NODE_ACCENTS, accentLabel, type AccentId } from '@/canvas-model/accents';
import { providerCommandDialog } from '@/chat/dialog-state';
import DiffSyntaxWorker from '@/chat/diff-syntax.worker?worker';
import { openLogin } from '@/chat/login';
import { useMachinePlatform } from '@/chat/machine-platform';
import { openForkDialog } from '@/chat/open-fork';
import { RUIMTE_COMMAND_LOOKS, RUIMTE_TOOL_LOOKS } from '@/chat/ruimte-command-look';
import { readBackgroundOutput, readToolOutput } from '@/chat/tool-output';
import { gitStatusConcernsChat } from '@/chat/ui-refresh';
import { visualHostFor } from '@/chat/visuals';
import { codeHighlighter } from '@/code-highlighter';
import { CODE_THEMES } from '@/code-themes';
import { desktop, openInSystemBrowser } from '@/desktop/bridge';
import { downloadBlob } from '@/download';
import { renderEmptyThread, renderMessageActions, renderToolActions, renderToolResult, useExpandingCommands } from '@/extensions/chat-seams';
import { renderCodeFence } from '@/extensions/code-fences';
import { ProjectGlyph } from '@/project/ProjectGlyph';
import { useUiProjects } from '@/project/ui-projects';
import { currentEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useEndpointLabel } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { isScratchProject, useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useServers } from '@/state/server';
import { useSettings } from '@/state/settings';
import { useTasks } from '@/state/tasks';
import { useTheme } from '@/state/theme';
import { useToasts } from '@/state/toasts';
import { useUi } from '@/state/ui';
import { machineTransport, transportFor, type Transport } from '@/transport';
import { readPiece } from '@/transport-api/piece';
import { readResource } from '@/transport/byte-transfer';
import { machineAnswers, useMachineAnswers } from '@/transport/features';
import { machineResourceKey, useMachineUrl } from '@/transport/machine-url';
import { RuimteMark } from '@/ui/RuimteMark';

/* Every action goes through the registry as the person who clicked, the same door Voice uses. */
const PERSON_CHAT_ACTIONS: ChatActions = {
    ...PERSON_PROMPT_CLIENTS,
    clear: async (chatId, force) => {
        await perform('chat.clear', { chatId, force });
    },
    stopTurn: async (chatId, subagents) => {
        await perform('chat.stopTurn', { chatId, subagents });
    },
    unqueue: async (chatId, messageId) => {
        await perform('chat.unqueue', { chatId, messageId });
    },
    editQueued: async (chatId, messageId, edit) => (await perform('chat.editQueued', { chatId, messageId, ...edit })).message,
    moveQueued: async (chatId, messageId, after) => (await perform('chat.moveQueued', { chatId, messageId, after })).moved,
    stopQueue: async (chatId, stops) => {
        await perform('chat.stopQueue', { chatId, stops });
    },
    send: async (chatId, text) => {
        await perform('chat.send', { chatId, prompt: text });
    },
    sendNow: async (chatId, messageId) => {
        await perform('chat.sendNow', { chatId, messageId });
    },
    compact: async (chatId) => {
        await perform('chat.compact', { chatId });
    },
    configure: async (chatId, patch) => {
        await perform('chat.configure', { chatId, model: null, option: null, ...patch });
    },
    continueOn: async (chatId, account) => {
        await perform('chat.continueOn', { chatId, account });
    },
    turnDiff: async (chatId, turnId) => (await perform('chat.turnDiff', { chatId, turnId })).diff,
    // Only the thread reads this, so it asks the chat's machine directly rather than through the registry.
    toolOutput: (chatId, itemId) => readToolOutput(transportFor(endpointOfNodeId(chatId)), chatId, itemId),
    backgroundOutput: (chatId, taskId) => readBackgroundOutput(transportFor(endpointOfNodeId(chatId)), chatId, taskId),
    stopSubagent: async (chatId, toolUseId) => {
        await perform('chat.stopSubagent', { chatId, toolUseId });
    },
    stopTask: async (chatId, taskId) => {
        await perform('chat.stopTask', { chatId, taskId });
    },
    goal: async (chatId, action) => {
        await perform('chat.goal', { chatId, change: action });
    }
};

function requireTransport(endpointId: string): Transport {
    const transport = transportFor(endpointId);
    if (transport === null) {
        throw new Error(i18next.t('chat:offline'));
    }
    return transport;
}

/*
 * The marks of the providers the shared `AgentIcon` has none for. Grok's is the xAI logo. Antigravity's is the one
 * Google lists in the ACP registry (agentclientprotocol/registry, `antigravity-acp/icon.svg`).
 */
const AGENT_MARKS: Partial<Record<AgentKind, AgentMark>> = {
    antigravity: {
        title: 'Antigravity',
        viewBox: '0 0 16 16',
        path: 'M14.1452 14.6818C14.9937 15.3182 16.2664 14.894 15.0997 13.7273C11.5998 10.3333 12.3421 1 7.99366 1C3.64518 1 4.3876 10.3333 0.887603 13.7273C-0.385123 15 0.993664 15.3182 1.84215 14.6818C5.13002 12.4545 4.9179 8.5303 7.99366 8.5303C11.0694 8.5303 10.8573 12.4545 14.1452 14.6818Z'
    },
    grok: {
        title: 'Grok',
        path: 'M6.469 8.776 16.512 23h-4.464L2.005 8.776H6.47Zm-.004 7.9 2.233 3.164L6.467 23H2l4.465-6.324ZM22 2.582V23h-3.659V7.764L22 2.582ZM22 1l-9.952 14.095-2.233-3.163L17.533 1H22Z'
    }
};

export function configureChat(): void {
    configureChatStorage({ namespace: 'ruimte' });
}

function useAttachmentUrl(endpointId: string, chatId: string, attachmentId: string) {
    const resource = { kind: 'attachment', chatId, attachmentId } as const;

    // Over a direct connection every mount gets another blob URL, so the picture is known by its key.
    return { ...useMachineUrl(resource, endpointId), key: machineResourceKey(endpointId, resource) };
}

function useCodeThemes(): { light: string; dark: string } {
    const light = useSettings((s) => s.codeThemeLight);
    const dark = useSettings((s) => s.codeThemeDark);

    return { light, dark };
}

// The iPhone app's words for an item of a newer machine, so a person reads the same on both.
function useUnknownItemWords(): { item: string; request: string } {
    const { t } = useTranslation('chat');

    return { item: t('unknownItem.item'), request: t('unknownItem.request') };
}

function useProjectLook(endpointId: string, projectId: string | null): { name: string; mark: ReactNode } | null {
    const summary = useProjectList(
        (s) => s.projects.find((row) => row.endpointId === endpointId && projectId !== null && row.summary.projectId === projectId)?.summary
    );

    if (summary === undefined) {
        return null;
    }

    return {
        name: summary.name,
        mark: createElement(ProjectGlyph, {
            projectId: summary.projectId,
            endpointId,
            icon: summary.icon,
            color: summary.color,
            size: 16,
            scratch: summary.scratch === true
        })
    };
}

/*
 * What the chat takes from Ruimte that the start screen may already need. What only a workspace draws
 * is in `workspace-host.ts`, so none of it reaches the first chunk.
 */
export const CHAT_HOST: ChatHostLayer = {
    agentMarks: AGENT_MARKS,
    accents: {
        all: NODE_ACCENTS,
        featured: FEATURED_ACCENTS,
        label: (id) => accentLabel(id as AccentId),
        current: () => useSettings.getState().accent
    },
    renderCodeFence,
    renderEmptyThread,
    renderMessageActions,
    renderToolActions,
    renderToolResult,
    useExpandingCommands,
    notify: (toast) => void useToasts.getState().show(toast),
    actions: PERSON_CHAT_ACTIONS,
    intelligentUi: {
        link: async (endpointId, payload) => requireTransport(endpointId).request('ui.link', payload),
        diff: async (endpointId, payload) => {
            const transport = requireTransport(endpointId);
            // A machine from before open diffs leaves the Diff the chip it was.
            return machineAnswers(transport.connection, 'ui.diff')
                ? await transport.request('ui.diff', payload)
                : { state: 'refused', code: 'diffs-unsupported' };
        },
        subscribe: (endpointId, chatId, changed) => {
            // The transport that outlives its link, so a subscription made before the first socket or kept past an idle close still hears.
            const transport = machineTransport(endpointId);
            const project = (): { projectId: string; folder: string } | null => (endpointId === currentEndpointId() ? useProject.getState().current : null);
            const off = [
                transport.on('git.status', ({ cwd }) => {
                    const chatCwd = useChats.getState().statusByKey[endpointKey(endpointId, chatId)]?.info.cwd ?? null;
                    if (gitStatusConcernsChat(cwd, project(), chatCwd)) {
                        changed();
                    }
                }),
                transport.on('launch.status', (status) => {
                    const current = project();
                    if (current === null || status.projectId === current.projectId) {
                        changed();
                    }
                }),
                transport.on('task.changed', ({ task }) => {
                    if (task.parentId === chatId) {
                        changed();
                    }
                })
            ];
            return () => {
                for (const stop of off) {
                    stop();
                }
            };
        },
        useProjects: useUiProjects,
        query: async (endpointId, payload) => requireTransport(endpointId).request('ui.query', payload),
        sendChoice: async (_endpointId, payload) => {
            const result = await perform('chat.uiChoice', payload);
            return result.queued ? 'queued' : 'sent';
        }
    },
    searchFiles: async (endpointId, cwd, query, limit) => (await machineTransport(endpointId).request('fs.search', { cwd, query, limit })).files,
    attachments: {
        useUrl: useAttachmentUrl,
        read: async (endpointId, chatId, attachmentId) => {
            const transport = requireTransport(endpointId);
            return readResource((piece) => readPiece(transport, piece), { kind: 'attachment', chatId, attachmentId }, { maxBytes: CHAT_MODEL_MAX_BYTES });
        },
        open: (endpointId, chatId, attachmentId, suggestedName) => {
            void (async () => {
                const transport = requireTransport(endpointId);
                const image = await readResource((piece) => readPiece(transport, piece), { kind: 'attachment', chatId, attachmentId });
                const bridge = desktop();
                if (bridge?.openImage) {
                    await bridge.openImage(suggestedName, new Uint8Array(await image.arrayBuffer()), image.type);
                } else {
                    downloadBlob(image, suggestedName);
                }
            })().catch((error: unknown) =>
                useToasts.getState().show({
                    kind: 'error',
                    title: i18next.t('chat:generatedImage.openFailed'),
                    description: messageOf(error)
                })
            );
        },
        saveToProject: async (endpointId, chatId, attachmentId) => {
            try {
                const transport = requireTransport(endpointId);
                // The dialog and its folder tree belong to a workspace, so the start screen loads none of it.
                const { requestImageSave } = await import('@/surface/image-save');
                return await requestImageSave(transport, chatId, attachmentId);
            } catch (error) {
                useToasts.getState().show({
                    kind: 'error',
                    title: i18next.t('chat:generatedImage.saveFailed'),
                    description: messageOf(error)
                });
                return null;
            }
        }
    },
    visuals: visualHostFor(window.location.origin, openInSystemBrowser),
    code: {
        useMode: () => useTheme((s) => s.resolved),
        useThemes: useCodeThemes,
        custom: CODE_THEMES,
        highlighter: codeHighlighter,
        syntaxWorker: () => new DiffSyntaxWorker(),
        editor: async () => {
            const { loadEditorEngine } = await import('@/surface/panels/editor-engine');
            return loadEditorEngine();
        }
    },
    useStreaming: () => useSettings((s) => s.chatStreaming),
    useSendDelivery: () => useSettings((s) => (s.chatSteerByDefault ? 'steer' : 'queue')),
    useHidesToolCalls: () => useSettings((s) => s.chatHideToolCalls),
    useUnknownItemWords,
    tasks: {
        useTasks: (endpointId) => useTasks((s) => s.byEndpoint[endpointId]),
        useTask: (endpointId, taskId) => useTasks((s) => (taskId === null ? null : (s.byEndpoint[endpointId]?.[taskId] ?? null)))
    },
    confirm: {
        stopSubagents: (endpointId, chatId, run) => void askBeforeStoppingSubagents(transportFor(endpointId), chatId, run),
        stopTask: (endpointId, childId, title, run) => void askBeforeStoppingTask(transportFor(endpointId), childId, title, run)
    },
    openLogin,
    useProjectLook,
    fork: openForkDialog,
    openSettings: (section) => useUi.getState().setSettings({ open: true, section }),
    useMachineLabel: (endpointId) => useEndpointLabel(endpointId),
    // A shell of its own over the settings, so it works with no project open; the command waits for the person's Enter.
    runProviderCommand: (endpointId, kind, command) => providerCommandDialog.set({ endpointId, kind, command }),
    useMachinePlatform,
    providerKeyNote: () => i18next.t('settings:providers.keyNote'),
    useResumeAtReset: (endpointId) => useServers((s) => s.byEndpoint[endpointId]?.resumeAtReset === true),
    useCanReorderAccounts: (endpointId) => useMachineAnswers(endpointId, 'accounts.reorder'),
    useCanShareAccountConfig: (endpointId) => useMachineAnswers(endpointId, 'accounts.shareConfig'),
    useCanEditQueued: (endpointId) => useMachineAnswers(endpointId, 'chat.editQueued'),
    useCanOrderQueue: (endpointId) => {
        const moves = useMachineAnswers(endpointId, 'chat.moveQueued');
        const stops = useMachineAnswers(endpointId, 'chat.stopQueue');
        return moves && stops;
    },
    // A chat on screen belongs to the project the window shows; an account id only means something on that project's machine.
    useAccountRule: (endpointId) => {
        const accounts = useDocument((s) => s.accounts);
        return endpointId === currentEndpointId() ? accounts : null;
    },
    // A chat of the Chats project is a conversation of its own, so it opens the way one does.
    useWelcome: () => useProject((s) => isScratchProject(s.current)),
    commandLooks: RUIMTE_COMMAND_LOOKS,
    toolLooks: RUIMTE_TOOL_LOOKS,
    saidBy: { name: 'Ruimte', mark: createElement(RuimteMark, { size: 14 }) }
};
