import { Button, Icon, IconButton, messageOf, Popover, Tooltip } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import {
    HostCheckStateSchema,
    type FromMachine,
    type HostBranchChange,
    type HostChange,
    type HostCheck,
    type HostCheckState,
    type HostThread,
    type HostUnreachableReason
} from '@ruimte/contracts';
import clsx from 'clsx';
import i18next from 'i18next';
import {
    CircleCheck,
    CircleDashed,
    CirclePlay,
    CircleX,
    ExternalLink,
    GitMerge,
    GitPullRequest,
    GitPullRequestClosed,
    GitPullRequestDraft,
    MessageSquarePlus,
    MessageSquareText,
    type LucideIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openInSystemBrowser } from '@/desktop/bridge';
import { offerFailedCheck, offerThreads, threadPlace } from '@/git/pull-request-to-chat';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpointLabel } from '@/state/endpoints';
import { useProject } from '@/state/project';
import { toastFailure } from '@/state/toasts';
import { knownWord } from '@/transport-api/known-word';
import { useTransport } from '@/workspace/context';

// Enough for the error and what led to it; a whole log is on the page of the check.
const LOG_LINES = 200;

type ShownState = 'draft' | 'open' | 'merged' | 'closed';

interface Look {
    readonly icon: LucideIcon;
    readonly className: string;
}

const STATES: Record<ShownState, Look> = {
    draft: { icon: GitPullRequestDraft, className: 'text-text-muted' },
    open: { icon: GitPullRequest, className: 'text-status-idle' },
    merged: { icon: GitMerge, className: 'text-text-muted' },
    closed: { icon: GitPullRequestClosed, className: 'text-status-error' }
};

const CHECKS: Record<HostCheckState, Look> = {
    failure: { icon: CircleX, className: 'text-status-error' },
    pending: { icon: CirclePlay, className: 'text-status-running' },
    success: { icon: CircleCheck, className: 'text-status-idle' },
    neutral: { icon: CircleDashed, className: 'text-text-muted' },
    skipped: { icon: CircleDashed, className: 'text-text-muted' }
};
// What asks for something first.
const CHECK_ORDER = Object.keys(CHECKS) as HostCheckState[];

function shownState({ state, draft }: Pick<HostBranchChange, 'state' | 'draft'>): ShownState {
    return state === 'open' && draft ? 'draft' : state;
}

/* The checks in one look and one sentence, null where there are none or the pull request is over and they no longer matter. */
function checksSummary({ state, checks }: HostBranchChange): (Look & { text: string }) | null {
    const count = CHECK_ORDER.reduce((sum, each) => sum + checks[each], 0);

    if (count === 0 || state !== 'open') {
        return null;
    }

    const formatted = formatNumber(count);

    if (checks.failure > 0) {
        return { ...CHECKS.failure, text: i18next.t('panels:git.pullRequest.checks.failed', { count, formatted, failed: formatNumber(checks.failure) }) };
    }

    if (checks.pending > 0) {
        const running = formatNumber(checks.pending);

        return {
            ...CHECKS.pending,
            text: i18next.t('panels:git.pullRequest.checks.running', { count, formatted, running, passed: formatNumber(count - checks.pending) })
        };
    }

    return { ...CHECKS.success, text: i18next.t('panels:git.pullRequest.checks.passed', { count, formatted }) };
}

/* What the reviewers left, for a pull request that is still open. */
function reviewSummary({ state, review, openThreads }: HostBranchChange): string | null {
    if (state !== 'open') {
        return null;
    }

    if (openThreads > 0) {
        return i18next.t('panels:git.pullRequest.openComments', { count: openThreads, formatted: formatNumber(openThreads) });
    }

    return review === 'approved' ? i18next.t('panels:git.pullRequest.approved') : null;
}

interface PullRequestProps {
    change: HostBranchChange;
    /* The folder that has the branch out, where a new chat works. */
    cwd: string;
}

/*
 * The pull request of a branch: its number, its state and how its checks went, with the checks by name behind a click.
 * `detailed` writes out what a list only shows as icons.
 */
export function PullRequestButton({ change, cwd, detailed = false }: PullRequestProps & { detailed?: boolean }) {
    const { t } = useTranslation('panels');
    useFormatLocale();
    const [open, setOpen] = useState(false);
    const state = shownState(change);
    const checks = checksSummary(change);
    const review = reviewSummary(change);
    const stateText = t(`git.pullRequest.state.${state}`, { number: String(change.number) });
    const words = [stateText, checks?.text, review].filter((part) => typeof part === 'string').join(', ');

    return (
        <Popover.Root open={open} onOpenChange={setOpen}>
            <Tooltip label={`${words}. ${change.title}`} disabled={open}>
                <Popover.Trigger
                    render={<Button size="xs" className={clsx('relative min-w-0 tabular-nums', detailed ? '-ml-2 max-w-full self-start' : 'shrink-0')} />}
                    aria-label={words}
                >
                    <Icon icon={STATES[state].icon} size={14} className={clsx('shrink-0', STATES[state].className)} />
                    <span className="shrink-0">{detailed ? stateText : `#${change.number}`}</span>
                    {checks !== null && <Icon icon={checks.icon} size={14} className={clsx('shrink-0', checks.className)} />}
                    {detailed && checks !== null && <span className="min-w-0 truncate text-text-muted">{checks.text}</span>}
                    {!detailed && review !== null && change.openThreads > 0 && (
                        <Icon icon={MessageSquareText} size={14} className="shrink-0 text-status-needs-you" />
                    )}
                    {detailed && review !== null && <span className="min-w-0 truncate text-text-muted">{review}</span>}
                </Popover.Trigger>
            </Tooltip>
            <Popover.Popup align="start" sideOffset={6} className="flex max-h-96 w-96 flex-col">
                <PullRequestDetails change={change} cwd={cwd} close={() => setOpen(false)} />
            </Popover.Popup>
        </Popover.Root>
    );
}

type ReadPullRequest = Pick<HostChange, 'checks' | 'threads' | 'threadsCut'>;

/* A check in a state this version cannot name counts as failed, never as passed, as the machine reads its host. */
function readable({ checks, threads, threadsCut }: FromMachine<HostChange>): ReadPullRequest {
    return { checks: checks.map((check) => ({ ...check, state: knownWord(HostCheckStateSchema.options, check.state) ?? 'failure' })), threads, threadsCut };
}

/* The whole pull request, read when a person opens it. */
function usePullRequest(ref: string): { read: ReadPullRequest | null; failure: string | null } {
    const transport = useTransport();
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const [answer, setAnswer] = useState<{ read: ReadPullRequest | null; failure: string | null }>({ read: null, failure: null });

    useEffect(() => {
        if (projectId === null) {
            return;
        }

        let alive = true;
        transport.request('host.change', { projectId, ref }).then(
            ({ change }) => alive && setAnswer({ read: readable(change), failure: null }),
            (error: unknown) => alive && setAnswer({ read: null, failure: messageOf(error) })
        );

        return () => {
            alive = false;
        };
    }, [transport, projectId, ref]);

    return answer;
}

function PullRequestDetails({ change, cwd, close }: PullRequestProps & { close: () => void }) {
    const { t } = useTranslation('panels');
    const { read, failure } = usePullRequest(change.ref);
    const checks = (read?.checks ?? []).toSorted((left, right) => CHECK_ORDER.indexOf(left.state) - CHECK_ORDER.indexOf(right.state));
    const threads = read?.threads ?? [];

    function addThreads(chosen: readonly HostThread[], event: { clientX: number; clientY: number }): void {
        const at = { x: event.clientX, y: event.clientY };
        close();
        offerThreads(cwd, change, chosen, at);
    }

    return (
        <>
            <p className="line-clamp-2 shrink-0 px-3 pt-3 pb-2 text-sm break-words text-text">{change.title}</p>
            <div className="min-h-0 grow overflow-y-auto px-1 pb-1 text-sm">
                {read === null && (
                    <p className="px-2 py-1.5 text-xs break-words text-text-muted">
                        {failure === null ? t('git.pullRequest.loading') : t('git.pullRequest.failed', { message: failure })}
                    </p>
                )}
                {read !== null && checks.length === 0 && <p className="px-2 py-1.5 text-xs text-text-muted">{t('git.pullRequest.noChecks')}</p>}
                {checks.length > 0 && (
                    <ul aria-label={t('git.pullRequest.checksLabel')}>
                        {checks.map((check, index) => (
                            <CheckRow key={`${check.workflow ?? ''} ${check.name} ${index}`} change={change} cwd={cwd} check={check} close={close} />
                        ))}
                    </ul>
                )}
                {threads.length > 0 && (
                    <ul aria-label={t('git.pullRequest.commentsLabel')} className="mt-1 border-t border-border pt-1">
                        {threads.map((thread, index) => (
                            <li key={`${threadPlace(thread)} ${index}`} className="flex items-start gap-2 rounded-md px-2 py-1.5">
                                <span className="flex h-5 shrink-0 items-center text-text-muted">
                                    <Icon icon={MessageSquareText} size={14} />
                                </span>
                                <span className="flex min-w-0 grow flex-col">
                                    <span className="truncate font-mono text-xs text-text-muted">{threadPlace(thread)}</span>
                                    <span className="line-clamp-3 break-words whitespace-pre-wrap text-text select-text">{thread.comments[0]?.body}</span>
                                </span>
                                <IconButton
                                    icon={MessageSquarePlus}
                                    size="xs"
                                    label={t('chat:selection.title')}
                                    onClick={(event) => addThreads([thread], event)}
                                />
                            </li>
                        ))}
                    </ul>
                )}
                {read?.threadsCut === true && <p className="px-2 py-1.5 text-xs text-text-muted">{t('git.pullRequest.moreComments')}</p>}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 border-t border-border p-2">
                {change.url.startsWith('https://') && (
                    <Button variant="secondary" size="sm" onClick={() => openInSystemBrowser(change.url)}>
                        <Icon icon={ExternalLink} size={14} /> {t('git.pullRequest.open')}
                    </Button>
                )}
                {threads.length > 1 && (
                    <Button size="sm" onClick={(event) => addThreads(threads, event)}>
                        {t('git.pullRequest.addComments')}
                    </Button>
                )}
            </div>
        </>
    );
}

function CheckRow({ change, cwd, check, close }: PullRequestProps & { check: HostCheck; close: () => void }) {
    const { t } = useTranslation('panels');
    const transport = useTransport();
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const [reading, setReading] = useState(false);
    const rowRef = useRef<HTMLLIElement>(null);
    const look = CHECKS[check.state];

    async function add(event: { clientX: number; clientY: number }): Promise<void> {
        if (projectId === null) {
            return;
        }

        const at = { x: event.clientX, y: event.clientY };
        setReading(true);

        try {
            const { log } = await transport.request('host.checkLog', {
                projectId,
                ref: change.ref,
                check: check.name,
                ...(check.workflow === undefined ? {} : { workflow: check.workflow }),
                tail: LOG_LINES
            });

            // Whoever closed the list meanwhile no longer waits for the log.
            if (rowRef.current === null) {
                return;
            }

            close();
            offerFailedCheck(cwd, change.number, check, log, at);
        } catch (error) {
            toastFailure(t('git.pullRequest.logFailed', { name: check.name }), error);
        }

        setReading(false);
    }

    return (
        <li ref={rowRef} className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1">
            <Icon icon={look.icon} size={14} className={clsx('shrink-0', look.className)} />
            <span className="flex min-w-0 grow flex-col">
                <span className="truncate text-text">{check.name}</span>
                {check.workflow !== undefined && <span className="truncate text-xs text-text-muted">{check.workflow}</span>}
            </span>
            <span className="shrink-0 text-xs text-text-muted">{t(`git.pullRequest.check.${check.state}`)}</span>
            {check.state === 'failure' && check.hasLog && (
                <IconButton
                    icon={MessageSquarePlus}
                    size="xs"
                    label={t('git.pullRequest.addCheck', { name: check.name })}
                    disabled={reading}
                    onClick={(event) => void add(event)}
                />
            )}
        </li>
    );
}

/* Why no pull request shows, once for the panel. Whoever has no CLI of the host never asked for any, so that says nothing. */
export function PullRequestsUnreachable({ reason, onRetry }: { reason: HostUnreachableReason | null; onRetry: () => void }) {
    const { t } = useTranslation('panels');
    const machine = useEndpointLabel(useEndpointId()) ?? t('devices.thisMachine');

    if (reason === null || reason === 'gh-missing') {
        return null;
    }

    return (
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5 text-xs text-text-muted">
            <span className="min-w-0 grow">
                {reason === 'gh-unauthenticated' ? t('git.pullRequest.signIn', { machine }) : t('git.pullRequest.unreachable')}
            </span>
            <Button size="xs" className="shrink-0" onClick={onRetry}>
                {t('common:action.retry')}
            </Button>
        </div>
    );
}
