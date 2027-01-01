import type { ChatClient } from '@adecore/agents-react/chat';
import { useChats } from '@adecore/agents-react/state';
import { ActionRefusal } from '@ruimte/actions';
import type { SessionClient } from '@/clients/terminal/session-client';
import { endpointOfChatId, looseChat } from '@/project/loose-chats';
import { chatSinkFor } from '@/state/chats';
import { endpointKey } from '@/state/keys';
import { endpointOfNodeId } from '@/state/node-endpoint';
import { chatClientFor, sessionClientFor } from '@/workspace/connections';

function unknownMachine(nodeId: string): ActionRefusal {
    return new ActionRefusal('no-machine', `“${nodeId}” runs on a machine this client does not know, so nothing was sent.`);
}

/* The chats of the machine a chat runs on. A machine this client has no row for refuses, so nothing lands on the active machine. */
export function chatClientOfNode(nodeId: string): ChatClient {
    const chats = chatClientFor(endpointOfChatId(nodeId));
    if (chats === null) {
        throw unknownMachine(nodeId);
    }
    return chats;
}

/*
 * The same for what acts on the chat. An idle chat leaves the memory of its machine, so a read of its thread brings
 * it back first: a loose one, since opening it would take a person out of their project, and a node's that no view
 * here has shown yet.
 */
export async function loadedChatClientOf(chatId: string): Promise<ChatClient> {
    const chats = chatClientOfNode(chatId);
    const endpointId = endpointOfChatId(chatId);
    const known = useChats.getState().byKey[endpointKey(endpointId, chatId)] !== undefined;
    if (!chats.isMounted(chatId) && (looseChat(chatId) !== null || !known)) {
        const { info } = await chats.inspect(chatId);
        // On connect a machine names only its loaded chats, so an idle one has no row. A row that is here may be newer than this reply.
        if (useChats.getState().byKey[endpointKey(endpointId, chatId)] === undefined) {
            chatSinkFor(endpointId).status(chatId, info);
        }
    }
    return chats;
}

export function sessionClientOfNode(nodeId: string): SessionClient {
    const sessions = sessionClientFor(endpointOfNodeId(nodeId));
    if (sessions === null) {
        throw unknownMachine(nodeId);
    }
    return sessions;
}
