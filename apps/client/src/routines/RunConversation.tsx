import type { ChatSendExtras } from '@adecore/agents-react/chat';
import type { RoutineRun } from '@ruimte/contracts';
import { useState } from 'react';
import { MachineChatActions } from '@/chat/MachineChatActions';
import { HiddenChat } from '@/nodes/HiddenChat';
import { ArtifactOpenerContext } from '@/output/artifact-opener';
import { openArtifactFrom } from '@/output/open-in-project';
import { useProject } from '@/state/project';
import { closeRoutineCard } from '@/state/routines-panel';
import { TransportError } from '@/transport-api/transport';
import { chatClientFor } from '@/workspace/connections';

/* The height of a conversation in the card, which is the thread's own plus its composer's between these. */
const LEAST_PX = 240;
const MOST_PX = 560;

/* A run of any project is answered from Home, where the action of the open project has none to send in. */
async function sendToRun(endpointId: string, chatId: string, text: string, extras: ChatSendExtras): Promise<void> {
    const chats = chatClientFor(endpointId);

    if (chats === null) {
        throw new TransportError('no-machine', 'This machine is no longer in the list');
    }

    await chats.send(chatId, text, extras);
}

interface RunConversationProps {
    endpointId: string;
    run: RoutineRun;
    chatId: string;

    /* As tall as what is around it, rather than as its thread. */
    fill: boolean;

    /* The artifact the run delivers to, whose versions open beside the conversation. */
    artifactId: string | undefined;
    onVersion(versionId: string): void;
}

/* The whole conversation of a run, with its questions and the composer, as a chat view draws one. */
export function RunConversation({ endpointId, run, chatId, fill, artifactId, onVersion }: RunConversationProps) {
    const onHome = useProject((s) => s.current === null);
    // At its most until the thread is laid out, so its rows are measured rather than guessed.
    const [height, setHeight] = useState(MOST_PX);

    const openVersion = (opened: string, title: string, versionId: string | null, clicked: string): void => {
        if (opened === artifactId) {
            onVersion(clicked);

            return;
        }

        closeRoutineCard();
        void openArtifactFrom({ endpointId, projectId: run.projectId }, opened, title, versionId);
    };

    const chat = (
        <HiddenChat
            chatId={chatId}
            projectId={run.projectId}
            revision={`${run.state}:${run.endedAt ?? ''}`}
            onSend={onHome ? (text, extras) => sendToRun(endpointId, chatId, text, extras) : undefined}
            onContentHeight={(content, composer) => setHeight(Math.min(MOST_PX, Math.max(LEAST_PX, Math.ceil(content + composer))))}
        />
    );

    return (
        <div className={fill ? 'flex min-h-0 grow flex-col' : 'flex min-h-0 flex-col'} style={fill ? undefined : { height }}>
            <ArtifactOpenerContext value={openVersion}>
                {onHome ? <MachineChatActions endpointId={endpointId}>{chat}</MachineChatActions> : chat}
            </ArtifactOpenerContext>
        </div>
    );
}
