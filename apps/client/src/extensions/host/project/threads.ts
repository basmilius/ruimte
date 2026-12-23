import { callMachine } from '@/extensions/host/project/calls';
import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { useDocument } from '@/state/document';
import { nodeRefsOfView } from '@/state/view-nodes';
import { machineAnswers } from '@/transport/features';
import type { ChatThread, NodeRef } from '../../../../../../packages/extension/project';

/* The chats of the project in front, on a canvas or as a view of their own. */
export function chatIdsHere(): Set<string> {
    const nodes = useDocument.getState().views.flatMap((view) => nodeRefsOfView(view));

    return new Set(nodes.flatMap(({ id, kind }) => (kind === 'chat' ? [id] : [])));
}

/* For a machine from before `extension.projectCall`, whose requests take any chat it runs: it is held to the project in front here. */
export function assertChatHere(chatId: string): void {
    currentProjectId();

    if (!chatIdsHere().has(chatId)) {
        throw new Refused('not-found', `No chat ${chatId} in this project`);
    }
}

/*
 * What an agent reads of one node of the project in front, only when it is of this kind: each kind takes its own
 * permission, so a chat's id handed to `terminals.read` reads nothing. The machine skips another kind before it reads;
 * one from before `kind` reads it all the same, which the check here then drops.
 */
async function readNodeText(id: string, nodeId: string, kind: 'terminal' | 'chat'): Promise<string> {
    const { sources } = await extensionRequest(callScope().link, 'extension.contextRead', { id, projectId: currentProjectId(), nodeIds: [nodeId], kind });
    const source = sources[0];

    if (source?.kind !== kind) {
        throw new Refused('not-found', `No ${kind} ${nodeId} in this project`);
    }

    return source.text;
}

/* A machine from before `extension.projectCall` only reads a terminal on a canvas. */
export async function readTerminal(id: string, terminal: NodeRef): Promise<string> {
    if (machineAnswers(callScope().link.connection, 'extension.projectCall')) {
        return (await callMachine(id, 'terminals.read', [terminal])) as string;
    }

    return readNodeText(id, terminal.id, 'terminal');
}

/* A chat as `server/` reads it, also one in a view of its own. A machine from before `extension.chatRead` only reads one on a canvas. */
export async function readChatThread(id: string, chat: NodeRef, options: { since?: number } | undefined): Promise<ChatThread> {
    const { link } = callScope();

    if (machineAnswers(link.connection, 'extension.projectCall')) {
        return (await callMachine(id, 'chats.read', [chat, options])) as ChatThread;
    }

    assertChatHere(chat.id);

    if (!machineAnswers(link.connection, 'extension.chatRead')) {
        return { text: await readNodeText(id, chat.id, 'chat'), seq: 0, whole: true };
    }

    // A machine from before `since` answers the whole thread with neither of the two.
    const { text, seq = 0, whole = true } = await extensionRequest(link, 'extension.chatRead', { id, chatId: chat.id, ...options });

    return { text, seq, whole };
}
