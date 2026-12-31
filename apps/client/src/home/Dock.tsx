import { failedSendOutcome, type ChatSendAnswer, type ChatSendExtras } from '@adecore/agents-react/chat';
import { Composer } from '@adecore/agents-react/chat/ui';
import { useChatRow, useChats } from '@adecore/agents-react/state';
import { Dialog, IconButton } from '@adecore/ui';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps, type FocusEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HiddenChat } from '@/nodes/HiddenChat';
import { endpointKey } from '@/state/keys';
import { useEndpointConnection } from '@/transport/status';
import { chatClientFor } from '@/workspace/connections';
import { useAgentStanding } from './agent-standing';
import { AgentSetupLine } from './AgentSetupLine';
import { AnswerPanel } from './AnswerPanel';
import { carryDraft, FollowsUp, handOverDraft, questionOf, setQuestion, useQuestion } from './asking';
import { useAskingChatId } from './asking-chats';
import { conversationDialog } from './conversation';
import { PageFailure } from './EmptyPage';
import { FirstQuestion } from './FirstQuestion';
import { homeErrorOf } from './home-errors';
import type { HomeMachine } from './home-machine';
import { HomeChatHost } from './HomeChatHost';
import { answerHome, askHome, prepareHomeChat, switchHomeChat, type HomePage } from './pages';
import { useAnswer, useWholeAnswer } from './use-answer';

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
                    <HiddenChat chatId={chatId} revision={chatId} onSend={(text, extras) => answerHome(endpointId, chatId, text, extras)} />
                </HomeChatHost>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

interface FocusKeeperProps {
    endpointId: string;
    onChange: (within: boolean) => void;
    children: ReactNode;
}

/* Says whether the focus is in the box, a menu it opened included. */
function FocusKeeper({ endpointId, onChange, children }: FocusKeeperProps) {
    const leave = (event: FocusEvent): void => {
        // A window that goes to the back gives the focus back later, and the box loses it by itself while it sends.
        const comesBack = event.relatedTarget === null && (document.activeElement === event.target || questionOf(endpointId).sending);

        if (!comesBack) {
            onChange(false);
        }
    };

    return (
        <div className="contents" onFocus={() => onChange(true)} onBlur={leave}>
            {children}
        </div>
    );
}

/* The composer of one chat, which takes the focus only from the box it replaces. Later changes would pull it out of the box's own controls. */
function BoxComposer({ focused, ...props }: ComponentProps<typeof Composer>) {
    const [startsFocused] = useState(focused);

    return <Composer {...props} collapsible focused={startsFocused} />;
}

interface ChatBoxProps {
    endpointId: string;
    focusWithin: boolean;
    onFocusWithin: (within: boolean) => void;
    /* The chat of the last question, whose answer stands over the box. */
    last: string | null;
    /* The empty chat for the next one. */
    next: string | null;
    /* Whether the machine takes a question of this device now. */
    usable: boolean;
    placeholder: string;
}

interface Boxed {
    chatId: string;
    /* It is the last chat, where it or an agent under it asks the person something its own composer lets them answer. */
    asks: boolean;
    /* It is the last chat and the next message goes on there: its answer is open, or it asks the person something. */
    follows: boolean;
}

/*
 * The chat whose composer the box shows. It stays until the one after it was read, so the box never loses its controls
 * between two questions. What a message in it does goes by how things stand now.
 */
function useBoxed(endpointId: string, last: string | null, next: string | null, answerOpen: boolean): Boxed | null {
    const asks = useAskingChatId(endpointId, last) !== null;
    const follows = asks || answerOpen;
    const chatId = follows ? last : (next ?? last);
    const [shown, setShown] = useState<string | null>(null);
    const isRead = (id: string | null) => (state: ReturnType<typeof useChats.getState>) =>
        id !== null && state.byKey[endpointKey(endpointId, id)]?.info !== undefined;
    const read = useChats(isRead(chatId));
    const stays = useChats(isRead(shown));

    if (chatId !== null && chatId !== shown && (read || !stays)) {
        setShown(chatId);
    }

    return shown === null ? null : { chatId: shown, asks: asks && shown === last, follows: follows && shown === last };
}

function ChatBox({ endpointId, focusWithin, onFocusWithin, last, next, usable, placeholder }: ChatBoxProps) {
    const { status } = useEndpointConnection(endpointId);
    const answer = useAnswer(last);
    const boxed = useBoxed(endpointId, last, next, answer.view === 'open');
    const chatId = boxed?.chatId ?? null;
    const follows = boxed?.follows === true;
    const info = useChatRow(chatId ?? '', (row) => row?.info);
    const { failure, sending, draft } = useQuestion(endpointId);
    const before = useRef<Boxed | null>(null);
    const open = status === 'open';
    const read = info !== undefined;
    useWholeAnswer(endpointId, open ? last : null);

    useEffect(() => (open && last !== null ? chatClientFor(endpointId)?.observe(last) : undefined), [endpointId, last, open]);
    useEffect(() => (open && next !== null ? chatClientFor(endpointId)?.observe(next) : undefined), [endpointId, next, open]);

    // The box for the first question makes room while that question may still be refused.
    useEffect(() => {
        if (read && chatId !== null && !follows && !sending && draft !== '') {
            handOverDraft(endpointId, chatId);
        }
    }, [read, sending, draft, endpointId, chatId, follows]);

    // What a person typed goes along to the chat their next message goes to, and stays where it is while they answer one.
    useEffect(() => {
        if (boxed !== null && before.current !== null && before.current.chatId !== boxed.chatId && !boxed.asks && !before.current.asks) {
            carryDraft(before.current.chatId, boxed.chatId);
        }

        before.current = boxed;
    }, [boxed]);

    // A send that timed out or lost its link may have arrived, so the composer does not offer it again.
    const send = async (text: string, extras: ChatSendExtras): Promise<ChatSendAnswer> => {
        // A composer leaves out how to deliver only Continue and a command of the CLI. Continue is about the turn that was
        // stopped in this chat, so the machine hears of that one and refuses it once another question took its place.
        const continues = extras.delivery === undefined && !text.startsWith('/');

        try {
            setQuestion(endpointId, { failure: null });
            await ((follows || continues) && chatId !== null ? answerHome(endpointId, chatId, text, extras) : askHome(endpointId, text, extras));

            return 'sent';
        } catch (e) {
            setQuestion(endpointId, { failure: homeErrorOf(e) });

            return failedSendOutcome(e);
        }
    };

    return (
        <>
            {failure !== null && info !== undefined && answer.view !== 'open' && (
                <p role="alert" className="pointer-events-auto mb-2 rounded-lg bg-surface px-3 py-2 text-xs text-status-error">
                    {failure}
                </p>
            )}
            <div className="relative">
                {last !== null && <AnswerPanel endpointId={endpointId} chatId={last} answer={answer} refusal={failure} closed={usable ? null : placeholder} />}
                {/* Over the fade around the answer. */}
                <div className="relative">
                    <FocusKeeper endpointId={endpointId} onChange={onFocusWithin}>
                        {info === undefined || chatId === null ? (
                            <FirstQuestion endpointId={endpointId} disabled={!usable} placeholder={placeholder} />
                        ) : (
                            <FollowsUp value={follows}>
                                <BoxComposer
                                    key={chatId}
                                    chatId={chatId}
                                    info={info}
                                    focused={focusWithin}
                                    disabled={!usable}
                                    providerFixed={follows}
                                    onSend={send}
                                    onRetarget={(provider, selection) => switchHomeChat(endpointId, { provider, selection })}
                                />
                            </FollowsUp>
                        )}
                    </FocusKeeper>
                </div>
            </div>
        </>
    );
}

/* The prompt box of Home: the composer of the chat for the next question with the latest answer over it, or the way to the first one. */
export function Dock({ machine, page }: { machine: HomeMachine; page: HomePage }) {
    const { t } = useTranslation('home');
    const talking = conversationDialog.useOpen();
    // Kept here, since the box for the first question and the composer after it are two places on the page.
    const [focusWithin, setFocusWithin] = useState(false);
    const last = page.state?.chat?.chatId ?? null;
    const next = page.state?.next?.chatId ?? null;
    const usable = page.standing === 'ready';
    const agent = useAgentStanding(machine.id);
    const missing = agent === 'missing';
    const placeholder =
        page.standing === 'away'
            ? t('box.away', { machine: machine.name })
            : page.standing === 'outdated'
              ? t('machine.outdated', { machine: machine.name })
              : t('box.placeholder');

    // An error is about the machine that was asked and the visit it was asked in.
    useEffect(() => () => setQuestion(machine.id, { failure: null }), [machine.id]);

    // A conversation that is gone closes, or the next one would open by itself.
    const gone = last === null;
    useEffect(() => {
        if (gone) {
            conversationDialog.set(false);
        }
    }, [gone]);

    // A question takes the chat that waited for it, and the next one gets another.
    const taken = next === null;
    useEffect(() => {
        if (usable && taken && !missing) {
            prepareHomeChat(machine.id);
        }
    }, [usable, taken, missing, machine.id]);

    // Without an agent there is nobody to ask, though the last answer stays to read.
    const asksNothing = usable && missing && last === null;

    // A chat has one composer at a time, so the box makes room for the one under the whole conversation.
    return (
        <>
            {usable && agent !== 'ready' && <AgentSetupLine machine={machine} standing={agent} alone={asksNothing} />}
            {!asksNothing && last === null && next === null && (
                // Outside the host of a chat, which needs a machine this client has a row for: its menu leads to another one.
                <FocusKeeper endpointId={machine.id} onChange={setFocusWithin}>
                    <FirstQuestion key={machine.id} endpointId={machine.id} disabled={!usable} placeholder={placeholder} />
                </FocusKeeper>
            )}
            {!asksNothing && (last !== null || next !== null) && !talking && (
                <HomeChatHost key={machine.id} endpointId={machine.id} box>
                    <ChatBox
                        endpointId={machine.id}
                        focusWithin={focusWithin}
                        onFocusWithin={setFocusWithin}
                        last={last}
                        next={next}
                        usable={usable}
                        placeholder={placeholder}
                    />
                </HomeChatHost>
            )}
            {last !== null && <Conversation endpointId={machine.id} chatId={last} failure={page.failure} />}
        </>
    );
}
