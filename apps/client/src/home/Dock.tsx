import { failedSendOutcome, type ChatSendAnswer, type ChatSendExtras } from '@adecore/agents-react/chat';
import { Composer } from '@adecore/agents-react/chat/ui';
import { useChatRow } from '@adecore/agents-react/state';
import { Dialog, IconButton } from '@adecore/ui';
import { X } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { HiddenChat } from '@/nodes/HiddenChat';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { handOverDraft, setQuestion, useQuestion } from './asking';
import { conversationDialog } from './conversation';
import { PageFailure } from './EmptyPage';
import { FirstQuestion } from './FirstQuestion';
import { homeErrorOf } from './home-errors';
import type { HomeMachine } from './home-machine';
import { HomeChatHost } from './HomeChatHost';
import { LatestAnswer } from './LatestAnswer';
import { askHome, prepareHomeChat, type HomePage } from './pages';

// The CLI of the Home chat stays the one it began with.
function keepProvider(): Promise<void> {
    return Promise.resolve();
}

function Conversation({ endpointId, chatId, failure }: { endpointId: string; chatId: string; failure: string | null }) {
    const { t } = useTranslation(['home', 'common']);
    const open = conversationDialog.useOpen();
    const close = (): void => conversationDialog.set(false);

    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup className="flex h-[calc(100dvh-4rem)] w-[920px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0">
                <div className="flex shrink-0 items-center gap-3 px-5 py-3">
                    <Dialog.Title size="lg" className="grow">
                        {t('conversation.title')}
                    </Dialog.Title>
                    <IconButton icon={X} label={t('common:action.close')} onClick={close} />
                </div>
                {/* The dialog stands over the page that says it, and nothing can be sent from here either until it is tried again. */}
                {failure !== null && (
                    <div className="shrink-0 px-5 pb-3">
                        <PageFailure endpointId={endpointId} reason={failure} />
                    </div>
                )}
                <HomeChatHost endpointId={endpointId}>
                    <HiddenChat chatId={chatId} revision={chatId} onSend={(text, extras) => askHome(endpointId, text, extras)} />
                </HomeChatHost>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

interface ChatBoxProps {
    endpointId: string;
    chatId: string;
    /* Whether the machine takes a question of this device now. */
    usable: boolean;
    placeholder: string;
}

function ChatBox({ endpointId, chatId, usable, placeholder }: ChatBoxProps) {
    const { status } = useEndpointConnection(endpointId);
    const info = useChatRow(chatId, (row) => row?.info);
    const { failure, sending, draft } = useQuestion(endpointId);
    const open = status === 'open';
    const read = info !== undefined;

    useEffect(() => (open ? chatClientFor(endpointId)?.observe(chatId) : undefined), [endpointId, chatId, open]);

    // The box for the first question makes room while that question may still be refused.
    useEffect(() => {
        if (read && !sending && draft !== '') {
            handOverDraft(endpointId, chatId);
        }
    }, [read, sending, draft, endpointId, chatId]);

    if (info === undefined) {
        return <FirstQuestion endpointId={endpointId} disabled={!usable} placeholder={placeholder} />;
    }

    // A send that timed out or lost its link may have arrived, so the composer does not offer it again.
    const send = async (text: string, extras: ChatSendExtras): Promise<ChatSendAnswer> => {
        try {
            setQuestion(endpointId, { failure: null });
            await askHome(endpointId, text, extras);

            return 'sent';
        } catch (e) {
            setQuestion(endpointId, { failure: homeErrorOf(e) });

            return failedSendOutcome(e);
        }
    };

    return (
        <>
            <LatestAnswer endpointId={endpointId} chatId={chatId} />
            {failure !== null && (
                <p role="alert" className="pointer-events-auto mb-2 rounded-lg bg-surface px-3 py-2 text-xs text-status-error">
                    {failure}
                </p>
            )}
            <Composer chatId={chatId} info={info} focused disabled={!usable} providerFixed onSend={send} onRetarget={keepProvider} />
        </>
    );
}

/* The prompt box of Home: its chat with the latest answer over it, or the way to the first question. */
export function Dock({ machine, page }: { machine: HomeMachine; page: HomePage }) {
    const { t } = useTranslation('home');
    const talking = conversationDialog.useOpen();
    const chat = page.state?.chat ?? null;
    const usable = page.standing === 'ready';
    const placeholder =
        page.standing === 'away'
            ? t('box.away', { machine: machine.name })
            : page.standing === 'outdated'
              ? t('machine.outdated', { machine: machine.name })
              : t('box.placeholder');

    // An error is about the machine that was asked and the visit it was asked in.
    useEffect(() => () => setQuestion(machine.id, { failure: null }), [machine.id]);

    // A conversation that is gone closes, or the next one would open by itself.
    const gone = chat === null;
    useEffect(() => {
        if (gone) {
            conversationDialog.set(false);
        }
    }, [gone]);

    useEffect(() => {
        if (usable && gone) {
            prepareHomeChat(machine.id);
        }
    }, [usable, gone, machine.id]);

    // A chat has one composer at a time, so the box makes room for the one under the whole conversation.
    return (
        <>
            {chat === null && (
                // Outside the host of a chat, which needs a machine this client has a row for: its menu leads to another one.
                <FirstQuestion key={machine.id} endpointId={machine.id} disabled={!usable} placeholder={placeholder} />
            )}
            {chat !== null && !talking && (
                <HomeChatHost key={machine.id} endpointId={machine.id} box>
                    <ChatBox endpointId={machine.id} chatId={chat.chatId} usable={usable} placeholder={placeholder} />
                </HomeChatHost>
            )}
            {chat !== null && <Conversation endpointId={machine.id} chatId={chat.chatId} failure={page.failure} />}
        </>
    );
}
