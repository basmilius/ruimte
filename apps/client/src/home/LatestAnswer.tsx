import { Markdown } from '@adecore/agents-react/chat/ui';
import { useChatRow } from '@adecore/agents-react/state';
import { IconButton, ScrollArea, Surface, useNow } from '@adecore/ui';
import { MessagesSquare, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WorkingMark } from '@/attention/WorkingMark';
import { latestAnswerOf, showsAnswer } from './answer';
import { conversationDialog } from './conversation';

/* What the Home chat just said, short, over the prompt box. The rest of the conversation opens apart. */
export function LatestAnswer({ chatId }: { chatId: string }) {
    'use no memo';
    const { t } = useTranslation(['home', 'common']);
    const answer = useChatRow(chatId, latestAnswerOf);
    const status = useChatRow(chatId, (row) => row?.info?.status);
    const [dismissed, setDismissed] = useState<string | null>(null);
    const now = useNow(30_000, answer !== null);

    if (!showsAnswer({ status, answer, dismissed, now })) {
        return null;
    }

    const text = answer !== null && 'text' in answer && typeof answer.text === 'string' ? answer.text : null;

    return (
        <Surface render={<section aria-label={t('answer.label')} />} className="pointer-events-auto mb-2 flex flex-col rounded-2xl">
            <div className="flex h-9 items-center gap-2 pr-1.5 pl-4 text-xs text-text-muted">
                {status === 'running' && <WorkingMark plain />}
                <span>{t(status === 'running' ? 'answer.working' : 'answer.label')}</span>
                <span className="grow" />
                <IconButton icon={MessagesSquare} size="sm" label={t('conversation.open')} onClick={() => conversationDialog.set(true)} />
                {status !== 'running' && answer !== null && (
                    <IconButton icon={X} size="sm" label={t('common:action.close')} onClick={() => setDismissed(answer.id)} />
                )}
            </div>
            {text !== null && (
                <ScrollArea className="max-h-40" viewportClassName="px-4 pb-3 text-sm">
                    <Markdown text={text} fileLinks={false} />
                </ScrollArea>
            )}
        </Surface>
    );
}
