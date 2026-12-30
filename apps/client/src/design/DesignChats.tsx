import type { ChatState } from '@adecore/agents-react/chat';
import { ChatList, type ChatListEntry } from '@adecore/agents-react/chat/ui';
import { AgentIcon } from '@adecore/agents-react/providers';
import { useChats } from '@adecore/agents-react/state';
import { Icon, IconButton, PanelHeader, ScrollArea } from '@adecore/ui';
import { chatWaitAsk, type DesignPlace, type ViewChat } from '@ruimte/contracts';
import clsx from 'clsx';
import { ArrowLeft, MessageSquare, Plus } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChatAgentMenu } from '@/agents/AgentMenus';
import { addDesignChat } from '@/agents/nodes';
import { useComputer } from '@/computer/computer';
import { useDesignChatGlances } from '@/design/chat-glances';
import { ChatBody } from '@/nodes/ChatBody';
import { promptHeadline } from '@/prompts/prompt-headline';
import { useCardPrompts } from '@/prompts/use-card-prompts';
import { nodeWork } from '@/state/agent-work';
import { isUnseen, useAttention } from '@/state/attention';
import { useEndpointId } from '@/state/current-endpoint';
import { useDesignChat } from '@/state/design-chat';
import { useDesignOfChat } from '@/state/design-places';
import { endpointKey } from '@/state/keys';
import { nodeStop } from '@/state/node-stop';
import { nodeStatus, type StatusOf } from '@/state/sessions';
import { useTasks } from '@/state/tasks';
import { waitAskLine } from '@/state/wait-ask';
import { useTransportStatus } from '@/transport/status';

// The first one is what the dot on the way to the list shows, so what asks for a person goes ahead of what only informs.
const CHAT_NEWS = ['needs-you', 'error', 'working', 'finished'] as const;
type ChatNews = (typeof CHAT_NEWS)[number];

const LISTED_STATE: Record<ChatNews | 'paused', ChatState> = {
    'needs-you': 'needs-you',
    error: 'failed',
    paused: 'paused',
    working: 'working',
    finished: 'finished'
};

/* What each chat of a design has to tell a person, on the machine of the project. A chat at rest is left out, as is one with only a command left running. */
function useChatNews(chats: readonly ViewChat[]): ReadonlyMap<string, ChatNews | 'paused'> {
    const endpointId = useEndpointId();
    const activity = useChats((state) => state.activityByKey);
    const unseen = useAttention((state) => state.unseen);
    const tasks = useTasks((state) => state.byEndpoint[endpointId]);
    // An app an agent asks for leaves its chat `running`, so those cards count beside the status.
    const approvals = useComputer((state) => state.approvals[endpointId]);
    const news = new Map<string, ChatNews | 'paused'>();

    for (const chat of chats) {
        const node: StatusOf = { id: chat.id, kind: 'chat' };
        const status = nodeStatus(node, {}, activity, endpointId);
        const work = nodeWork(node, {}, activity, endpointId, tasks);
        const stop = nodeStop(node, activity, endpointId);

        if (approvals?.some((approval) => approval.nodeId === chat.id)) {
            news.set(chat.id, 'needs-you');
        } else if (status === 'needs-you' || status === 'error') {
            news.set(chat.id, status);
        } else if (stop?.state === 'failed') {
            news.set(chat.id, 'error');
        } else if (work === 'turn' || work === 'delegating') {
            news.set(chat.id, 'working');
        } else if (stop?.state === 'paused') {
            news.set(chat.id, 'paused');
        } else if (isUnseen(unseen, endpointId, chat.id)) {
            news.set(chat.id, 'finished');
        }
    }

    return news;
}

const NEWS_DOT: Record<ChatNews, string> = {
    'needs-you': 'bg-status-needs-you',
    error: 'bg-status-error',
    working: 'bg-status-running',
    finished: 'bg-status-idle'
};

/* What a waiting chat asks: a request of its CLI, or a card Ruimte raised for it. Its last words where neither is known. */
function ChatAsk({ chatId, line }: { chatId: string; line: string | undefined }) {
    const endpointId = useEndpointId();
    const ask = useChats((state) => state.activityByKey[endpointKey(endpointId, chatId)]?.info.requests);
    const card = useCardPrompts(endpointId, chatId)[0];
    const asked = chatWaitAsk(ask);

    if (asked !== null) {
        return waitAskLine(asked);
    }

    return card === undefined ? line : promptHeadline({ kind: 'host', nodeId: chatId, prompt: card });
}

function DesignChatList({ design, currentId, focused }: { design: DesignPlace; currentId: string; focused: boolean }) {
    const { t } = useTranslation('common');
    const pick = useDesignChat((state) => state.pick);
    const [openedAt] = useState(() => Date.now());
    const list = useRef<HTMLElement>(null);
    const news = useChatNews(design.chats);
    const glances = useDesignChatGlances(design.chats, openedAt);

    // The button that opened the list went with the chat, and a keyboard would start again at the top of the window.
    const takeFocus = useEffectEvent(() => {
        if (focused && document.activeElement === document.body) {
            list.current?.querySelector<HTMLElement>('[aria-current]')?.focus();
        }
    });

    useEffect(() => takeFocus(), []);

    // The newest first, which the list keeps for two chats of the same moment.
    const entries = design.chats.toReversed().map((chat): ChatListEntry => {
        const latest = news.get(chat.id);
        const glance = glances.get(chat.id);
        const line = latest === 'needs-you' ? <ChatAsk chatId={chat.id} line={glance?.line} /> : glance?.line;

        return {
            id: chat.id,
            title: chat.name,
            createdAt: glance?.startedAt ?? openedAt,
            state: latest && LISTED_STATE[latest],
            icon: chat.node.provider ? <AgentIcon kind={chat.node.provider} size={14} /> : <Icon icon={MessageSquare} size={14} />,
            detail:
                latest !== 'finished' ? (
                    line
                ) : line === undefined ? (
                    t('unseen')
                ) : (
                    <>
                        <span
                            role="img"
                            aria-label={t('unseen')}
                            className={clsx('mr-1.5 inline-block size-1.5 rounded-full align-middle', NEWS_DOT.finished)}
                        />
                        {line}
                    </>
                )
        };
    });

    return (
        <ScrollArea className="min-h-0 grow" viewportClassName="p-2">
            <ChatList ref={list} chats={entries} currentId={currentId} onOpen={(chat) => pick(design.id, chat.id)} />
        </ScrollArea>
    );
}

interface DesignChatsProps {
    designId: string;
    chatId: string;
    focused: boolean;
    onCanvas?: boolean;
}

/*
 * The chat of a design under a bar with its name, or the list of every chat of the design in its place. The way to
 * the list carries a dot for what matters most of the other chats. A design a hidden agent works on has one chat and
 * no place in the project, so its chat stands without the bar.
 */
export function DesignChats({ designId, chatId, focused, onCanvas = false }: DesignChatsProps) {
    const design = useDesignOfChat(chatId);
    const listed = useDesignChat((state) => state.listing[designId] === true) && design !== null;

    return (
        <div className="flex h-full min-h-0 flex-col bg-surface">
            {design !== null && <DesignChatsHeader design={design} active={chatId} listed={listed} focused={focused} />}
            {listed ? (
                <DesignChatList design={design} currentId={chatId} focused={focused} />
            ) : (
                <div className="min-h-0 grow">
                    {/* Keyed on the chat, so every chat gets a thread of its own. */}
                    <ChatBody key={chatId} id={chatId} focused={focused} onCanvas={onCanvas} />
                </div>
            )}
        </div>
    );
}

function DesignChatsHeader({ design, active, listed, focused }: { design: DesignPlace; active: string; listed: boolean; focused: boolean }) {
    const { t } = useTranslation('shell');
    const pick = useDesignChat((state) => state.pick);
    const showList = useDesignChat((state) => state.showList);
    // A new chat would start work, which a machine out of reach cannot.
    const connected = useTransportStatus() === 'open';
    const { chats } = design;
    const shown = chats.find((chat) => chat.id === active) ?? chats.at(-1)!;
    const tabIndex = focused ? undefined : -1;
    const news = useChatNews(chats);
    const elsewhere = CHAT_NEWS.find((kind) => chats.some((chat) => chat.id !== shown.id && news.get(chat.id) === kind));
    const all = t('design.chats.all');

    return (
        <PanelHeader className={clsx('h-10! gap-1! pr-1.5!', listed ? 'pl-3!' : 'pl-1.5!')}>
            {!listed && (
                <span className="relative flex shrink-0">
                    <IconButton
                        size="sm"
                        icon={ArrowLeft}
                        label={elsewhere === undefined ? all : `${all}. ${t(`design.chats.elsewhere.${elsewhere}`)}`}
                        tabIndex={tabIndex}
                        onClick={() => showList(design.id, true)}
                    />
                    {elsewhere !== undefined && (
                        <span
                            aria-hidden="true"
                            className={clsx('pointer-events-none absolute top-0.5 right-0.5 size-2 rounded-full ring-2 ring-surface', NEWS_DOT[elsewhere])}
                        />
                    )}
                </span>
            )}
            <h2 className="min-w-0 grow truncate text-sm font-medium text-text">{listed ? t('design.chats.title') : shown.name}</h2>
            {connected && (
                <ChatAgentMenu
                    label={t('design.chats.new')}
                    icon={Plus}
                    tabIndex={tabIndex}
                    onPick={(provider, account) => {
                        const chatId = addDesignChat(design, provider, chats.length, account === undefined ? {} : { account });

                        if (chatId !== null) {
                            pick(design.id, chatId);
                        }
                    }}
                />
            )}
        </PanelHeader>
    );
}
