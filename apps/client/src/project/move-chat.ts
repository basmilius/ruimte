import type { ChatMovePayload, ChatMoveResult } from '@ruimte/contracts';
import { listProjects } from '@/clients/project/list';
import { showChatIn } from '@/project/new-chat';
import { fireAndForget } from '@/transport-api/transport';
import { connectedTransport } from '@/workspace/reach';

/*
 * Asks a machine to move a chat of Chats into a project and follows it only after the answer, along
 * the path a new chat takes: a refusal leaves the window where it was.
 */
export async function moveChatOn(endpointId: string, payload: ChatMovePayload): Promise<ChatMoveResult> {
    const { endpointId: id, transport } = await connectedTransport(endpointId);
    const result = await transport.request('chat.move', payload);
    void fireAndForget('listProjects', listProjects(id));
    await showChatIn(id, result.summary.projectId, result.viewId);
    return result;
}
