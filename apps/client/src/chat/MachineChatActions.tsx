import { ChatHostProvider, type ChatHostLayer } from '@adecore/agents-react';
import { actionsOf } from '@adecore/agents-react/chat';
import type { ReactNode } from 'react';
import { readBackgroundOutput, readToolOutput } from '@/chat/tool-output';
import { transportFor } from '@/transport';
import { chatScopeOf } from '@/workspace/chat-scope';

const layers = new Map<string, ChatHostLayer>();

function layerFor(endpointId: string): ChatHostLayer {
    let layer = layers.get(endpointId);

    if (layer === undefined) {
        layer = {
            actions: {
                ...actionsOf(chatScopeOf(endpointId), { actions: null }),
                // The two an older machine may not know, which the plain requests do not check.
                toolOutput: (chatId, itemId) => readToolOutput(transportFor(endpointId), chatId, itemId),
                backgroundOutput: (chatId, taskId) => readBackgroundOutput(transportFor(endpointId), chatId, taskId)
            }
        };
        layers.set(endpointId, layer);
    }

    return layer;
}

/* The actions of a chat outside the open project, asked of the machine it is on, whichever machine is active. */
export function MachineChatActions({ endpointId, children }: { endpointId: string; children: ReactNode }) {
    return (
        <ChatHostProvider key={endpointId} host={layerFor(endpointId)}>
            {children}
        </ChatHostProvider>
    );
}
