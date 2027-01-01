import { Button, ContextMenu, Tooltip } from '@adecore/ui';
import type { ProvenanceCommit, ProvenanceCommitChat } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { useChatsById } from '@/chat-offer/chat-chooser';
import { colorOfChat } from '@/editor-ai/agent-runs';
import { openChatAtTurn } from '@/editor-ai/chat-turn';
import { ChatOriginMark } from '@/editor-ai/ChatMark';
import { useCommitChats } from '@/editor-ai/use-commit-chats';
import { focusChat } from '@/plan/plan-actions';
import { useEndpointId } from '@/state/current-endpoint';

/* A row holds this many marks; the commit itself names every chat. */
const MARKS_SHOWN = 3;

/* The marks of the chats a commit came from, for its row in the log. */
export function CommitChatMarks({ commit }: { commit: ProvenanceCommit }) {
    const { t } = useTranslation('panels');

    return commit.chats.slice(0, MARKS_SHOWN).map((chat) => (
        <Tooltip key={chat.chatId} label={t(chat.certain ? 'git.origin.fromChat' : 'git.origin.possiblyFromChat', { chat: titleOf(chat, t) })} name>
            <span role="img" className="flex shrink-0 items-center">
                <ChatOriginMark provider={chat.provider} color={colorOfChat(chat.chatId)} certain={chat.certain} />
            </span>
        </Tooltip>
    ));
}

/* The rows of a commit's menu that lead to its chats; drawn only while the menu is open. */
export function CommitChatMenuItems({ commit }: { commit: ProvenanceCommit }) {
    const { t } = useTranslation('panels');
    const { canOpen, open } = useCommitChatOpener();

    return commit.chats.filter(canOpen).map((chat) => (
        <ContextMenu.Item key={chat.chatId} onClick={() => open(chat)}>
            <ChatOriginMark provider={chat.provider} color={colorOfChat(chat.chatId)} certain={chat.certain} />{' '}
            {t('git.chats.open', { chat: titleOf(chat, t) })}
        </ContextMenu.Item>
    ));
}

/* Where the work in a commit came from, with the way back to each chat. Nothing for a commit no chat is known of. */
export function CommitChats({ cwd, hash }: { cwd: string; hash: string }) {
    const { t } = useTranslation('panels');
    const commit = useCommitChats([{ cwd, hashes: [hash] }]).get(hash);

    if (commit === undefined) {
        return null;
    }

    const certain = commit.chats.filter((chat) => chat.certain);
    const possible = commit.chats.filter((chat) => !chat.certain);
    const openers = [...new Set(commit.chats.flatMap((chat) => chat.openedBy ?? []))];
    const trail = [
        ...(openers.length === 0 ? [] : [t('git.origin.openedBy', { chat: openers.join(', ') })]),
        ...(commit.mergedFrom === undefined ? [] : [t('git.origin.mergedFrom', { branch: commit.mergedFrom })])
    ];

    return (
        <div className="mt-2 flex flex-col gap-2 border-t border-border pt-2 text-xs">
            {certain.length > 0 && <ChatList label={t('git.origin.from')} chats={certain} />}
            {possible.length > 0 && <ChatList label={t(possible.length === 1 ? 'git.origin.possiblyFrom' : 'git.origin.possiblyFromOne')} chats={possible} />}
            {possible.length === 1 && <p className="text-text-faint">{t('git.origin.notCertain')}</p>}
            {trail.length > 0 && <p className="wrap-anywhere text-text-faint">{trail.join(' ')}</p>}
        </div>
    );
}

function ChatList({ label, chats }: { label: string; chats: readonly ProvenanceCommitChat[] }) {
    return (
        <section aria-label={label} className="flex flex-col gap-2">
            <p className="text-text-faint">{label}</p>
            {chats.map((chat) => (
                <ChatOfCommit key={chat.chatId} chat={chat} />
            ))}
        </section>
    );
}

function ChatOfCommit({ chat }: { chat: ProvenanceCommitChat }) {
    const { t } = useTranslation('panels');
    const { canOpen, open } = useCommitChatOpener();
    const turn = isAtTurn(chat) ? chat.turn : undefined;

    return (
        <div className="flex flex-col gap-1">
            <div className="flex min-w-0 items-center gap-1.5">
                <ChatOriginMark provider={chat.provider} color={colorOfChat(chat.chatId)} certain={chat.certain} />
                <span className="min-w-0 truncate font-medium text-text">{titleOf(chat, t)}</span>
                {turn !== undefined && <span className="shrink-0 text-text-faint">{t('file.agent.turn', { turn })}</span>}
            </div>
            {isAtTurn(chat) && chat.prompt !== undefined && <p className="line-clamp-2 wrap-anywhere text-text-muted">{chat.prompt}</p>}
            {chat.deleted === true ? (
                <p className="text-text-faint">{t('git.origin.deleted')}</p>
            ) : canOpen(chat) ? (
                <Button size="xs" variant="secondary" className="self-start" onClick={() => open(chat)}>
                    {turn !== undefined ? t('file.agent.openChatAtTurn', { turn }) : t('file.agent.openChat')}
                </Button>
            ) : (
                <p className="text-text-faint">{t('git.origin.elsewhere')}</p>
            )}
        </div>
    );
}

/* A guess names the chat alone: which turn of it that would be is a guess on top of a guess. */
function isAtTurn(chat: ProvenanceCommitChat): chat is ProvenanceCommitChat & { turnId: string } {
    return chat.certain && chat.turnId !== undefined;
}

function useCommitChatOpener(): { canOpen(chat: ProvenanceCommitChat): boolean; open(chat: ProvenanceCommitChat): void } {
    const endpointId = useEndpointId();
    const here = useChatsById();

    return {
        canOpen: (chat) => chat.deleted !== true && here.has(chat.chatId),
        open: (chat) => (isAtTurn(chat) ? openChatAtTurn(endpointId, chat.chatId, chat.turnId, 'prompt') : focusChat(chat.chatId))
    };
}

function titleOf(chat: ProvenanceCommitChat, t: ReturnType<typeof useTranslation<'panels'>>['t']): string {
    return chat.title || t('git.origin.untitled');
}
