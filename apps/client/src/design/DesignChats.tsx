import type { ComposerHeaderSlotProps } from '@adecore/agents-react';
import { useChats } from '@adecore/agents-react/state';
import { Icon, ProjectSwitcher, Spinner, Tooltip, type ProjectSwitcherItem } from '@adecore/ui';
import type { DesignPlace, ViewChat } from '@ruimte/contracts';
import { CircleCheck, MessageSquare, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ChatAgentMenu } from '@/agents/AgentMenus';
import { addDesignChat } from '@/agents/nodes';
import { nodeWork } from '@/state/agent-work';
import { isUnseen, useAttention } from '@/state/attention';
import { useEndpointId } from '@/state/current-endpoint';
import { useDesignChat } from '@/state/design-chat';
import { useDesignOfChat } from '@/state/design-places';
import { nodeStop } from '@/state/node-stop';
import { nodeStatus, type StatusOf } from '@/state/sessions';
import { useTasks } from '@/state/tasks';
import { StatusDot } from '@/surface/StatusDot';

// The first one is what the mark beside the picker shows, so what asks for a person goes ahead of what only informs.
const CHAT_NEWS = ['needs-you', 'error', 'working', 'finished'] as const;
type ChatNews = (typeof CHAT_NEWS)[number];

/* What each chat of a design has to tell a person, on the machine whose composer this is. A chat at rest is left out, as is one with only a command left running. */
function useChatNews(chats: readonly ViewChat[]): ReadonlyMap<string, ChatNews> {
    const endpointId = useEndpointId();
    const activity = useChats((state) => state.activityByKey);
    const unseen = useAttention((state) => state.unseen);
    const tasks = useTasks((state) => state.byEndpoint[endpointId]);
    const news = new Map<string, ChatNews>();

    for (const chat of chats) {
        const node: StatusOf = { id: chat.id, kind: 'chat' };
        const status = nodeStatus(node, {}, activity, endpointId);
        const work = nodeWork(node, {}, activity, endpointId, tasks);
        const stop = nodeStop(node, activity, endpointId);

        if (status === 'needs-you' || status === 'error') {
            news.set(chat.id, status);
        } else if (stop?.state === 'failed') {
            news.set(chat.id, 'error');
        } else if (work === 'turn' || work === 'delegating') {
            news.set(chat.id, 'working');
        } else if (stop === null && isUnseen(unseen, endpointId, chat.id)) {
            news.set(chat.id, 'finished');
        }
    }

    return news;
}

// The marks of the sidebar, drawn here since theirs reach the chats, which reach this header.
function ChatNewsMark({ news }: { news: ChatNews }) {
    const { t } = useTranslation(['canvas', 'common']);

    if (news === 'working') {
        return <Spinner size={12} label={t('canvas:status.running')} className="shrink-0 text-status-running" />;
    }

    if (news === 'finished') {
        return (
            <span role="img" aria-label={t('common:unseen')} className="inline-flex shrink-0 text-status-idle">
                <Icon icon={CircleCheck} size={12} />
            </span>
        );
    }

    return <StatusDot status={news} plain />;
}

function itemOf(chat: ViewChat, news?: ChatNews): ProjectSwitcherItem {
    return {
        id: chat.id,
        name: chat.name,
        icon: <Icon icon={MessageSquare} size={14} className="shrink-0 text-text-muted" />,
        hint: news && <ChatNewsMark news={news} />
    };
}

/*
 * The chats of a design at the top of its composer, picked like the pages over the canvas: every one,
 * the oldest first, so an earlier conversation stays one pick away, and a new one on any CLI. A new
 * chat a person starts comes into view; `new-chats.ts` says when one an agent starts does. Each says what it does, and a mark
 * beside the picker what matters most of the ones behind it. The composer of any other chat draws nothing.
 * A composer nobody may write in only switches between the chats, since a new one would start work.
 */
export function DesignComposerHeader({ chatId, disabled, focused }: ComposerHeaderSlotProps) {
    const design = useDesignOfChat(chatId);

    return design === null ? null : <DesignChats design={design} active={chatId} disabled={disabled} focused={focused} />;
}

function DesignChats({ design, active, disabled, focused }: { design: DesignPlace; active: string; disabled: boolean; focused: boolean }) {
    const { t } = useTranslation('shell');
    const pick = useDesignChat((state) => state.pick);
    const chats = design.chats;
    const shown = chats.find((chat) => chat.id === active) ?? chats.at(-1)!;
    const tabIndex = focused ? undefined : -1;
    const news = useChatNews(chats);
    const elsewhere = CHAT_NEWS.find((kind) => chats.some((chat) => chat.id !== shown.id && news.get(chat.id) === kind));

    return (
        <div data-composer-action className="flex shrink-0 items-center justify-between gap-1 border-b border-border px-1.5 py-1 text-xs">
            <div className="flex min-w-0 items-center gap-1">
                <ProjectSwitcher
                    tabIndex={tabIndex}
                    className="h-7 min-w-0 px-2"
                    label={t('design.chats.label')}
                    current={itemOf(shown)}
                    projects={chats.map((chat) => itemOf(chat, news.get(chat.id)))}
                    onSelect={(chat) => pick(design.id, chat.id)}
                />
                {elsewhere !== undefined && (
                    <Tooltip label={t(`design.chats.elsewhere.${elsewhere}`)}>
                        <span role="img" aria-label={t(`design.chats.elsewhere.${elsewhere}`)} className="inline-flex shrink-0 p-1">
                            <ChatNewsMark news={elsewhere} />
                        </span>
                    </Tooltip>
                )}
            </div>
            {!disabled && (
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
        </div>
    );
}
