import { Markdown } from '@adecore/agents-react/chat/ui';
import { Button, ButtonGroup, ErrorBoundary, Icon, IconButton, Menu, ScrollArea } from '@adecore/ui';
import clsx from 'clsx';
import { Check, ChevronRight, CircleAlert, Copy, Ellipsis, MessagesSquare, Pin, Square, X } from 'lucide-react';
import { useEffect, useRef, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import { ElapsedTime } from '@/attention/WaitLabel';
import { WorkingMark } from '@/attention/WorkingMark';
import { copyTextOrRefuse } from '@/clipboard';
import { useUiProjects } from '@/project/ui-projects';
import { partsOf, type Exchange } from './answer';
import { answerPort } from './answer-port';
import { putAnswer } from './answer-standing';
import { setQuestion } from './asking';
import { conversationDialog } from './conversation';
import { homeErrorOf } from './home-errors';
import { answerHome } from './pages';
import { UiBlockView } from './ui-block/UiBlockView';
import type { Answer } from './use-answer';

/* How long the line stays that says the page changed. The card lights up as well. */
const UPDATED_MS = 6000;

/* A line of its own over the prompt box. */
export function Line({ className, ...props }: ComponentProps<'div'>) {
    return (
        <div
            className={clsx(
                'pointer-events-auto mb-2 flex min-h-11 items-center gap-2 rounded-2xl border border-border bg-surface-raised pr-2 pl-5 text-sm',
                className
            )}
            {...props}
        />
    );
}

function AnswerBody({
    endpointId,
    chatId,
    answer,
    closed
}: {
    endpointId: string;
    chatId: string;
    answer: NonNullable<Exchange['answer']>;
    closed: string | null;
}) {
    const { t } = useTranslation('agent-chat');
    const project = useUiProjects(endpointId);

    return partsOf(answer).map((part, index) => {
        if (part.kind === 'words') {
            return <Markdown key={`words:${index}`} text={part.text} fileLinks={false} />;
        }

        const { block } = part;
        // The machine takes a choice and reads for a block only once its reply is done, which gives it a revision.
        const shut = closed ?? (block.revision === undefined ? t('blocks.choice.waiting') : null);
        const name = JSON.stringify(['home-answer', endpointId, chatId, answer.id, block.id]);
        const port = answerPort(endpointId, { chatId, itemId: answer.id, blockId: block.id, revision: block.revision ?? '' });

        return (
            <div key={name} className="overflow-hidden rounded-xl border border-border bg-surface pt-2">
                <ErrorBoundary label={block.id} compact resetKeys={[block.revision]}>
                    <UiBlockView
                        block={block}
                        name={name}
                        port={port}
                        project={project}
                        message={{ scopeId: endpointId, chatId, itemId: answer.id }}
                        closed={shut}
                    />
                </ErrorBoundary>
            </div>
        );
    });
}

/* Folds the answer once a person goes on with the page behind it. */
function useFoldOnPage(endpointId: string, id: string | null) {
    const panel = useRef<HTMLElement | null>(null);

    useEffect(() => {
        const page = panel.current?.closest('[data-home-page]') ?? null;

        if (id === null || page === null) {
            return;
        }

        const fold = (event: Event): void => {
            const dock = panel.current?.closest('[data-home-dock]');

            if (event.target instanceof Node && dock?.contains(event.target) !== true) {
                putAnswer(endpointId, id, 'folded');
            }
        };

        page.addEventListener('click', fold);

        return () => page.removeEventListener('click', fold);
    }, [endpointId, id]);

    return panel;
}

interface AnswerPanelProps {
    endpointId: string;
    chatId: string;
    answer: Answer;
    /* Why the last message from the box did not go through. */
    refusal: string | null;
    /* Why the machine can be asked nothing now. */
    closed: string | null;
}

/* The last question over the prompt box and what the agent said to it. */
export function AnswerPanel({ endpointId, chatId, answer: { exchange, running, view }, refusal, closed }: AnswerPanelProps) {
    const { t } = useTranslation(['home', 'common']);
    const id = exchange?.id ?? null;
    const panel = useFoldOnPage(endpointId, view === 'open' ? id : null);
    const updated = view === 'updated';

    useEffect(() => {
        if (!updated || id === null) {
            return;
        }

        const timer = setTimeout(() => putAnswer(endpointId, id, 'closed'), UPDATED_MS);

        return () => clearTimeout(timer);
    }, [updated, endpointId, id]);

    if (exchange === null || view === 'none') {
        return null;
    }

    const report = (e: unknown): void => setQuestion(endpointId, { failure: homeErrorOf(e) });

    const stop = (): void => {
        perform('chat.stopTurn', { chatId, subagents: false }).catch(report);
    };

    const tell = (text: string): void => {
        setQuestion(endpointId, { failure: null });
        answerHome(endpointId, chatId, text).catch(report);
    };

    const close = <IconButton icon={X} size="sm" label={t('common:action.close')} onClick={() => putAnswer(endpointId, exchange.id, 'closed')} />;

    if (view === 'working') {
        return (
            <Line role="status">
                <WorkingMark plain />
                <span className="grow text-text-muted">{t('answer.working')}</span>
                <IconButton icon={Square} size="sm" label={t('answer.stop')} onClick={stop} />
            </Line>
        );
    }

    if (updated) {
        return (
            <Line role="status">
                <Icon icon={Check} size={16} className="text-status-success" />
                <span className="grow">{t('answer.updated')}</span>
            </Line>
        );
    }

    if (view === 'folded') {
        return (
            <Line>
                <button
                    type="button"
                    className="flex min-h-11 min-w-0 grow items-center gap-2 text-left"
                    onClick={() => putAnswer(endpointId, exchange.id, 'open')}
                >
                    <span className="min-w-0 grow truncate">{exchange.question}</span>
                    {running ? <WorkingMark plain /> : <ElapsedTime since={exchange.at} />}
                </button>
                {close}
            </Line>
        );
    }

    const { answer } = exchange;
    const failure = refusal ?? (running ? null : exchange.failure);

    return (
        <section
            ref={panel}
            aria-label={t('answer.label')}
            className="home-card-shown home-answer pointer-events-auto absolute inset-x-0 bottom-full mb-2 flex flex-col overflow-hidden rounded-2xl border border-border bg-surface-raised"
        >
            {exchange.before !== null && (
                <button
                    type="button"
                    className="flex h-9 shrink-0 items-center gap-1.5 border-b border-separator px-5 text-left text-xs text-text-muted hover:text-text"
                    onClick={() => conversationDialog.set(true)}
                >
                    <Icon icon={ChevronRight} size={14} className="shrink-0" />
                    <span className="min-w-0 truncate">{exchange.before}</span>
                </button>
            )}
            <div className="flex shrink-0 items-start gap-2 pt-2 pr-2 pl-5">
                <h2 className="line-clamp-3 min-w-0 grow py-1 text-sm font-semibold wrap-break-word">{exchange.question}</h2>
                <ButtonGroup>
                    {running && <IconButton icon={Square} size="sm" label={t('answer.stop')} onClick={stop} />}
                    <Menu.Root>
                        <Menu.Trigger render={<IconButton icon={Ellipsis} size="sm" label={t('answer.menu')} />} />
                        <Menu.Popup align="end">
                            <Menu.Item onClick={() => conversationDialog.set(true)}>
                                <Icon icon={MessagesSquare} size={16} />
                                {t('conversation.open')}
                            </Menu.Item>
                            {answer !== null && (
                                <Menu.Item onClick={() => void copyTextOrRefuse(answer.text).catch(report)}>
                                    <Icon icon={Copy} size={16} />
                                    {t('answer.copy')}
                                </Menu.Item>
                            )}
                        </Menu.Popup>
                    </Menu.Root>
                    {close}
                </ButtonGroup>
            </div>
            <ScrollArea className="max-h-[60dvh]" viewportClassName="px-5 pt-1 pb-4">
                <div className="flex flex-col items-stretch gap-3 text-sm">
                    {answer !== null && <AnswerBody endpointId={endpointId} chatId={chatId} answer={answer} closed={closed} />}
                    {running && answer === null && (
                        <p role="status" className="flex items-center gap-2 text-text-muted">
                            <WorkingMark plain />
                            {t('answer.working')}
                        </p>
                    )}
                    {failure !== null && (
                        <div role="alert" className="flex items-center gap-2 rounded-lg bg-status-error/10 py-2 pr-2 pl-3 text-text">
                            <Icon icon={CircleAlert} size={16} className="shrink-0 text-status-error" />
                            <span className="min-w-0 grow">{failure}</span>
                            {refusal === null && exchange.repeatable && (
                                <Button size="sm" variant="secondary" disabled={closed !== null} onClick={() => tell(exchange.question)}>
                                    {t('answer.again')}
                                </Button>
                            )}
                        </div>
                    )}
                    {answer !== null && !running && failure === null && (
                        <Button size="sm" variant="secondary" className="self-start" disabled={closed !== null} onClick={() => tell(t('answer.keepRequest'))}>
                            <Icon icon={Pin} size={14} />
                            {t('answer.keep')}
                        </Button>
                    )}
                </div>
            </ScrollArea>
        </section>
    );
}
