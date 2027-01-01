import { Icon, Segmented, Tooltip } from '@adecore/ui';
import { formatNumber } from '@adecore/ui/format';
import type { ProvenanceFileChat } from '@ruimte/contracts';
import { Check, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ChooserChat } from '@/chat-offer/chat-chooser';
import { colorOfChat } from '@/editor-ai/agent-runs';
import { ChatOriginMark } from '@/editor-ai/ChatMark';
import type { ChatsSummary, StagedNote } from '@/git/changed-chats';
import { basenameOf } from '@/paths/file-path';
import { useGit, type GitChangesOrder } from '@/state/git';

export type ChatsById = ReadonlyMap<string, ChooserChat>;

/* What a chat is called, or that it is gone. */
function useChatName(byId: ChatsById): (chatId: string) => string {
    const { t } = useTranslation('panels');

    return (chatId) => byId.get(chatId)?.title || t('git.chats.gone');
}

interface ChatMarksProps {
    chats: readonly ProvenanceFileChat[];
    byId: ChatsById;
    /* Whether the row they stand in has the focus, so Tab goes on from it to their names. */
    reachable: boolean;
}

/* The chats that wrote in a changed file, a mark each: a dashed ring where that is a guess, a check once a person looked at everything. */
export function ChatMarks({ chats, byId, reachable }: ChatMarksProps) {
    const { t } = useTranslation('panels');
    const nameOf = useChatName(byId);

    return chats.map((chat) => {
        const who = t(chat.via === 'tool' ? 'git.chats.by' : 'git.chats.byPossibly', { chat: nameOf(chat.chatId) });
        const review =
            chat.pending === 0 ? t('git.chats.reviewed') : t('git.chats.changesToReview', { count: chat.pending, formatted: formatNumber(chat.pending) });

        return (
            <Tooltip key={chat.chatId} label={`${who}, ${review}`} name>
                <span role="img" tabIndex={reachable ? 0 : -1} className="flex shrink-0 items-center gap-0.5 rounded-sm">
                    <ChatOriginMark
                        provider={byId.get(chat.chatId)?.provider ?? chat.provider}
                        color={colorOfChat(chat.chatId)}
                        certain={chat.via === 'tool'}
                    />
                    {chat.pending === 0 && <Icon icon={Check} size={12} className="text-text-muted" />}
                </span>
            </Tooltip>
        );
    });
}

/* Above the list: how much of it came from chats, and the choice to sort by them once there is more than one. */
export function ChatsBar({ summary, byId }: { summary: ChatsSummary; byId: ChatsById }) {
    const { t } = useTranslation('panels');
    const nameOf = useChatName(byId);
    const order = useGit((s) => s.changesOrder);
    const several = summary.chatIds.length > 1;
    const files = several
        ? t('git.chats.fromMany', { count: summary.files, chats: formatNumber(summary.chatIds.length) })
        : t('git.chats.fromOne', { count: summary.files, chat: nameOf(summary.chatIds[0]!) });
    const review = summary.pending === 0 ? t('git.chats.allReviewed') : t('git.chats.toReview', { formatted: formatNumber(summary.pending) });

    return (
        <div className="flex min-h-9 shrink-0 items-center gap-2 px-3 py-1 text-xs text-text-muted">
            <span className="min-w-0 grow truncate">{`${files}, ${review}`}</span>
            {several && (
                <Segmented<GitChangesOrder>
                    size="sm"
                    label={t('git.chats.order')}
                    value={order}
                    options={[
                        { id: 'folders', label: t('git.chats.folders') },
                        { id: 'chats', label: t('git.chats.chats') }
                    ]}
                    onValueChange={(next) => useGit.getState().setChangesOrder(next)}
                />
            )}
        </div>
    );
}

/* Under the message: whose files are staged. It warns about a file that holds work of a chat besides, and never stops the commit. */
export function StagedFrom({ note, byId }: { note: StagedNote; byId: ChatsById }) {
    const { t } = useTranslation('panels');
    const nameOf = useChatName(byId);

    if (note.kind === 'shared') {
        const values = { count: note.paths.length, file: basenameOf(note.paths[0]!), chats: note.chatIds.map(nameOf).join(', ') };

        return (
            <p className="flex items-start gap-1.5 px-1 text-xs text-text">
                <Icon icon={TriangleAlert} size={14} className="shrink-0 text-status-needs-you" />
                <span className="min-w-0 wrap-anywhere">{note.also ? t('git.chats.alsoFrom', values) : t('git.chats.mixed', values)}</span>
            </p>
        );
    }

    const [only, ...others] = note.chatIds;
    const text =
        others.length > 0
            ? t('git.chats.fromMany', { count: note.files, chats: formatNumber(note.chatIds.length) })
            : t(note.possible ? 'git.chats.possiblyFromOne' : 'git.chats.fromOne', { count: note.files, chat: nameOf(only!) });

    return <p className="truncate px-1 text-xs text-text-muted">{text}</p>;
}
