import { composerWrites, failedSendOutcome, useSubagentTrail, type ChatSendAnswer, type ChatSendExtras } from '@adecore/agents-react/chat';
import { Composer, SubagentTimeline, Timeline } from '@adecore/agents-react/chat/ui';
import { useChatRow } from '@adecore/agents-react/state';
import { ErrorBoundary, LazyBoundary, messageOf } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import { OutputChatContext, OutputProjectContext } from '@/output/chat-scope';
import { useEndpointId } from '@/state/current-endpoint';
import { ConnectionNotice, NodeNotice } from '@/surface/nodes/NodeNotice';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';

const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 30_000;

// A run keeps the agent its routine names, and an agent the one its opener picked, so the composer never offers another one to switch to.
function keepProvider(): Promise<void> {
    return Promise.resolve();
}

/*
 * A hidden chat of the project, a routine's run or an agent a chat opened, drawn the way a chat view draws one.
 * This only observes it: it never opens one, and a person still answers its questions here.
 */
export function HiddenChat({
    chatId,
    projectId = null,
    revision,
    composer = true,
    onSend,
    onContentHeight
}: {
    chatId: string;
    /* The project of the chat, for one that may be of another project than the open one. */
    projectId?: string | null;
    /* Changes with whatever may have started the chat, which is then asked for again. */
    revision: string;
    composer?: boolean;
    /* Sends in place of the action of the open project, for a chat drawn outside one. */
    onSend?: (text: string, extras: ChatSendExtras) => Promise<void>;
    /* The thread's rows and padding once laid out and the composer's height, for a card that sizes itself to them. */
    onContentHeight?: (height: number, composerHeight: number) => void;
}) {
    const { t } = useTranslation('canvas');
    const endpointId = useEndpointId();
    const info = useChatRow(chatId, (row) => row?.info);
    const { status } = useEndpointConnection(endpointId);
    const { trail } = useSubagentTrail(chatId);
    const subagent = trail.at(-1);
    const [failure, setFailure] = useState<string | null>(null);
    /*
     * A run is on the list with its chat id before the outbox started that chat, so a first attach can
     * find no chat and the client never tries it again. Until the chat is read, a change of the run and
     * a growing pause try it again.
     */
    const [attempt, setAttempt] = useState(0);
    const [seenRevision, setSeenRevision] = useState(revision);
    const unread = info === undefined && status === 'open';
    if (revision !== seenRevision) {
        setSeenRevision(revision);
        if (unread) {
            setAttempt((count) => count + 1);
        }
    }

    useEffect(() => chatClientFor(endpointId)?.observe(chatId), [endpointId, chatId, attempt]);
    useEffect(() => {
        if (!unread) {
            return;
        }
        const timer = window.setTimeout(() => setAttempt((count) => count + 1), Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** attempt));
        return () => window.clearTimeout(timer);
    }, [attempt, unread]);

    // A send that timed out or lost its link may have arrived, so it is no refusal and the composer does not offer it again.
    const send = async (text: string, extras: ChatSendExtras): Promise<ChatSendAnswer> => {
        try {
            await (onSend ? onSend(text, extras) : perform('chat.send', { chatId, prompt: text, ...extras }));
            return 'sent';
        } catch (e) {
            setFailure(messageOf(e, t('chat.sendFailed')));
            return failedSendOutcome(e);
        }
    };

    return (
        <div className="chat-column relative flex min-h-0 grow flex-col bg-surface">
            <ConnectionNotice status={status} />
            {failure !== null && (
                <NodeNotice tone="error" onRetry={() => setFailure(null)}>
                    {failure}
                </NodeNotice>
            )}
            <OutputProjectContext value={projectId}>
                <OutputChatContext value={chatId}>
                    <LazyBoundary fallback={<div className="grow" />}>
                        <Timeline
                            chatId={chatId}
                            onContentHeight={onContentHeight}
                            composer={
                                composer &&
                                info && (
                                    <Composer
                                        chatId={chatId}
                                        info={info}
                                        focused={false}
                                        disabled={status !== 'open'}
                                        readOnly={!composerWrites(trail)}
                                        providerFixed
                                        onSend={send}
                                        onRetarget={keepProvider}
                                    />
                                )
                            }
                            overlay={
                                subagent && (
                                    <ErrorBoundary key={subagent.toolUseId} label={t('chat.conversationFailed')} resetKeys={[subagent.toolUseId]}>
                                        <SubagentTimeline chatId={chatId} toolUseId={subagent.toolUseId} />
                                    </ErrorBoundary>
                                )
                            }
                        />
                    </LazyBoundary>
                </OutputChatContext>
            </OutputProjectContext>
        </div>
    );
}
