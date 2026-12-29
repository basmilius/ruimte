import { Markdown } from '@adecore/agents-react/chat/ui';
import { useChatRow } from '@adecore/agents-react/state';
import { Button, ButtonGroup, IconButton, ScrollArea, Surface, useNow } from '@adecore/ui';
import { MessagesSquare, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { WorkingMark } from '@/attention/WorkingMark';
import { endpointKey } from '@/state/keys';
import { answerEndedAt, latestAnswerOf, showsAnswer, wordsOf } from './answer';
import { conversationDialog } from './conversation';

/* The answer a person put away in each Home chat, which stays away while the box makes room for the conversation or a project. */
const useDismissed = create<Record<string, string>>(() => ({}));

/* What the Home chat just said, short, over the prompt box. The rest of the conversation opens apart. */
export function LatestAnswer({ endpointId, chatId }: { endpointId: string; chatId: string }) {
    'use no memo';
    const { t } = useTranslation(['home', 'common']);
    const key = endpointKey(endpointId, chatId);
    const answer = useChatRow(chatId, latestAnswerOf);
    const endedAt = useChatRow(chatId, answerEndedAt);
    const status = useChatRow(chatId, (row) => row?.info?.status);
    const dismissed = useDismissed((all) => all[key] ?? null);
    const now = useNow(30_000, answer !== null);

    if (!showsAnswer({ status, answer, endedAt, dismissed, now })) {
        return null;
    }

    const text = answer?.kind === 'assistant' ? wordsOf(answer) : answer?.kind === 'note' ? answer.text : '';
    const blocks = answer?.kind === 'assistant' && (answer.ui?.length ?? 0) > 0;

    return (
        <Surface render={<section aria-label={t('answer.label')} />} className="pointer-events-auto mb-2 flex flex-col rounded-2xl">
            <div className="flex h-9 items-center gap-2 pr-1.5 pl-4 text-xs text-text-muted">
                {status === 'running' && <WorkingMark plain />}
                <span>{t(status === 'running' ? 'answer.working' : 'answer.label')}</span>
                <span className="grow" />
                <ButtonGroup>
                    <IconButton icon={MessagesSquare} size="sm" label={t('conversation.open')} onClick={() => conversationDialog.set(true)} />
                    {status !== 'running' && answer !== null && (
                        <IconButton icon={X} size="sm" label={t('common:action.close')} onClick={() => useDismissed.setState({ [key]: answer.id })} />
                    )}
                </ButtonGroup>
            </div>
            {text !== '' && (
                <ScrollArea className="max-h-28" viewportClassName="px-4 pb-3 text-sm">
                    <Markdown text={text} fileLinks={false} />
                </ScrollArea>
            )}
            {blocks && (
                <Button size="sm" variant="secondary" className="mx-4 mb-3 self-start" onClick={() => conversationDialog.set(true)}>
                    {t('answer.whole')}
                </Button>
            )}
        </Surface>
    );
}
