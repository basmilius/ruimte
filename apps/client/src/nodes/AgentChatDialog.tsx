import { Button, CloseButton, Dialog, ErrorBoundary } from '@adecore/ui';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAgentChats } from '@/chat-offer/chat-chooser';
import { HiddenChat } from '@/nodes/HiddenChat';
import { focusChat } from '@/plan/plan-actions';
import { agentChatDialog } from '@/surface/agent-chat-dialog';

/* The conversation of an agent that stands in no view of the project, over the window, with a way to the chat that opened it. */
export function AgentChatDialog() {
    const { t } = useTranslation(['canvas', 'common']);
    const requested = agentChatDialog.useRequest();
    // The last one asked for, so its conversation stays drawn while the dialog closes.
    const [shown, setShown] = useState(requested);
    const agent = useAgentChats().find((candidate) => candidate.id === shown) ?? null;

    if (requested !== null && requested !== shown) {
        setShown(requested);
    }

    // An agent another project opened is none of the next one's.
    useEffect(() => () => agentChatDialog.set(null), []);

    const close = (): void => agentChatDialog.set(null);

    return (
        <Dialog.Root open={requested !== null} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup className="flex h-[min(760px,calc(100dvh-80px))] w-[min(820px,94vw)] flex-col overflow-hidden p-0">
                <header className="flex shrink-0 items-center gap-2 border-b border-border py-2 pr-2 pl-4">
                    <div className="min-w-0 grow">
                        <Dialog.Title className="truncate">{agent?.title ?? t('agentChat.gone')}</Dialog.Title>
                        {agent !== null && agent.opener !== null && (
                            <p className="truncate text-xs text-text-muted">{t('agentChat.openedBy', { chat: agent.opener.title })}</p>
                        )}
                    </div>
                    {agent !== null && agent.opener !== null && (
                        <Button
                            size="sm"
                            onClick={() => {
                                close();
                                focusChat(agent.openedBy);
                            }}
                        >
                            {t('agentChat.showOpener')}
                        </Button>
                    )}
                    <CloseButton label={t('common:action.close')} onClick={close} />
                </header>
                {agent !== null && (
                    <ErrorBoundary label={t('chat.conversationFailed')} resetKeys={[agent.id]}>
                        <HiddenChat key={agent.id} chatId={agent.id} revision={agent.id} composer={agent.takesWork} />
                    </ErrorBoundary>
                )}
            </Dialog.Popup>
        </Dialog.Root>
    );
}
