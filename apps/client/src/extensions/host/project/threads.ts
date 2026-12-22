import { callScope, currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { extensionRequest } from '@/extensions/machine-request';
import { machineAnswers } from '@/transport/features';
import type { ChatThread } from '../../../../../../packages/extension/project';

/*
 * What an agent reads of one node of the project in front, only when it is of this kind: each kind takes its own
 * permission, so a chat's id handed to `terminals.read` reads nothing. The machine skips another kind before it reads;
 * one from before `kind` reads it all the same, which the check here then drops.
 */
export async function readNodeText(id: string, nodeId: string, kind: 'terminal' | 'chat'): Promise<string> {
    const { sources } = await extensionRequest(callScope().link, 'extension.contextRead', { id, projectId: currentProjectId(), nodeIds: [nodeId], kind });
    const source = sources[0];

    if (source?.kind !== kind) {
        throw new Refused('not-found', `No ${kind} ${nodeId} in this project`);
    }

    return source.text;
}

/* A chat as `server/` reads it, also one in a view of its own. A machine from before that request only reads one on a canvas. */
export async function readChatThread(id: string, chatId: string, since: number | undefined): Promise<ChatThread> {
    const { link } = callScope();

    if (!machineAnswers(link.connection, 'extension.chatRead')) {
        return { text: await readNodeText(id, chatId, 'chat'), seq: 0, whole: true };
    }

    // A machine from before `since` answers the whole thread with neither of the two.
    const { text, seq = 0, whole = true } = await extensionRequest(link, 'extension.chatRead', { id, chatId, ...(since === undefined ? {} : { since }) });

    return { text, seq, whole };
}
