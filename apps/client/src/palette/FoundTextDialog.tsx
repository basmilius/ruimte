import { Markdown } from '@adecore/agents-react/chat/ui';
import { planToMarkdown } from '@adecore/plan';
import { Button, CloseButton, Dialog, ErrorBoundary, ScrollArea, Spinner } from '@adecore/ui';
import { formatMoment } from '@adecore/ui/format';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useChatsById } from '@/chat-offer/chat-chooser';
import { focusChat } from '@/plan/plan-actions';
import { usePlans } from '@/plan/plans';
import { endpointKey } from '@/state/keys';
import { readableTask, useTasks } from '@/state/tasks';
import { foundTextDialog, type FoundText } from '@/surface/found-text';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import { useMachineAnswers } from '@/transport/features';

interface Shown {
    title: string;
    /* Null for a result the task list left out. */
    text: string | null;
    at: number;
    /* The chat the text belongs to: the one that gave the task, or the one with the plan. */
    chatId: string;
}

/* What a search found that no panel or view shows, read over the window with a way to its chat. */
export function FoundTextDialog() {
    const { t } = useTranslation(['shell', 'common']);
    const requested = foundTextDialog.useRequest();
    // The last one asked for, so its text stays drawn while the dialog closes.
    const [last, setLast] = useState(requested);

    if (requested !== null && requested !== last) {
        setLast(requested);
    }

    const shown = useFoundText(last);
    const unreadable = useResultRead(last, shown !== null && shown.text === null);
    const chat = useChatsById().get(shown?.chatId ?? '');

    // What one project found is none of the next one's.
    useEffect(() => () => foundTextDialog.set(null), []);

    const close = (): void => foundTextDialog.set(null);
    const chatTitle = chat?.title === '' ? t('palette.untitledChat') : chat?.title;

    return (
        <Dialog.Root open={requested !== null} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup className="flex max-h-[min(760px,calc(100dvh-80px))] w-[min(720px,94vw)] flex-col overflow-hidden p-0">
                <header className="flex shrink-0 items-center gap-2 border-b border-border py-2 pr-2 pl-4">
                    <div className="min-w-0 grow">
                        <Dialog.Title className="truncate">{shown?.title ?? t('palette.project.gone')}</Dialog.Title>
                        {shown !== null && (
                            <p className="truncate text-xs text-text-muted">
                                {chatTitle === undefined
                                    ? formatMoment(shown.at)
                                    : t('palette.project.forChatAt', { chat: chatTitle, at: formatMoment(shown.at) })}
                            </p>
                        )}
                    </div>
                    {chat !== undefined && (
                        <Button
                            size="sm"
                            onClick={() => {
                                close();
                                focusChat(chat.id);
                            }}
                        >
                            {t('palette.project.goToChat')}
                        </Button>
                    )}
                    <CloseButton label={t('common:action.close')} onClick={close} />
                </header>
                {shown !== null && shown.text === null && (
                    <div className="flex justify-center px-4 py-6 text-sm text-text-muted">
                        {unreadable ? t('palette.project.textFailed') : <Spinner size={14} />}
                    </div>
                )}
                {shown !== null && shown.text !== null && (
                    <ErrorBoundary label={t('palette.project.textFailed')} resetKeys={[shown.text]}>
                        <ScrollArea className="min-h-0 px-4 py-3">
                            <Markdown text={shown.text} fileLinks={false} />
                        </ScrollArea>
                    </ErrorBoundary>
                )}
            </Dialog.Popup>
        </Dialog.Root>
    );
}

/* Asks the machine for a result the task list left out. True once it could not be had. */
function useResultRead(found: FoundText | null, missing: boolean): boolean {
    const answers = useMachineAnswers(found?.endpointId ?? '', 'task.read');
    const [failed, setFailed] = useState<FoundText | null>(null);

    useEffect(() => {
        if (found?.kind !== 'result' || !missing || !answers) {
            return;
        }

        const { endpointId, taskId } = found;
        let left = false;
        void orNull('task.read', machineTransport(endpointId).request('task.read', { taskId })).then((answer) => {
            const task = answer?.task ? readableTask(answer.task) : null;

            if (left) {
                return;
            }

            if (task?.result) {
                useTasks.getState().putTask(endpointId, task);
            } else {
                setFailed(found);
            }
        });

        return () => {
            left = true;
        };
    }, [found, missing, answers]);

    return missing && (failed === found || !answers);
}

function useFoundText(found: FoundText | null): Shown | null {
    const task = useTasks((s) => (found?.kind === 'result' ? s.byEndpoint[found.endpointId]?.[found.taskId] : undefined));
    const plans = usePlans((s) => (found?.kind === 'plan' ? s.byChat[endpointKey(found.endpointId, found.chatId)] : undefined));

    if (task !== undefined && (task.result !== null || task.status === 'done')) {
        return { title: task.title, text: task.result?.text ?? null, at: task.settledAt ?? task.createdAt, chatId: task.parentId };
    }

    const plan = found?.kind === 'plan' ? plans?.find((candidate) => candidate.id === found.planId) : undefined;

    return plan === undefined || found?.kind !== 'plan'
        ? null
        : { title: plan.meta.title, text: planToMarkdown(plan), at: Date.parse(plan.createdAt), chatId: found.chatId };
}
