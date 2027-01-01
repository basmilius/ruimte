import type { ToolRunStep } from '@adecore/agents-react';
import { useChatRow, useChats } from '@adecore/agents-react/state';
import { Button, Icon, Spinner } from '@adecore/ui';
import type { BrowserRunSession } from '@ruimte/contracts';
import clsx from 'clsx';
import { CirclePause, Pause } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { PagePicture } from '@/browser-runs/PagePicture';
import { browserRunDialog, enlargePage, useEnlarged } from '@/browser-runs/picture-dialog';
import { pressBrowserRuns } from '@/browser-runs/press';
import { pageKey, readBrowserRun, type BrowserRunView, type RunLine, type RunPage } from '@/browser-runs/run';
import { pageLabel, runLine } from '@/browser-runs/words';
import type { RunPartCardProps } from '@/chat/run-parts';
import { Elapsed, RunCard, TAIL } from '@/chat/RunCard';
import { useNodeBrowserRunApprovals, useNodeBrowserRuns } from '@/state/browser-runs';
import { localEndpointLabel, useEndpointLabel } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { useServers } from '@/state/server';
import { useMachineAnswers } from '@/transport/features';

/* Twice as wide as a tile of a card in a wide window, so it stays sharp on a dense screen. */
const TILE_PICTURE_PX = 640;

/* What stands instead of the count under a page that runs no steps. */
function tileNote(page: RunPage): 'missing' | 'starting' | null {
    return page.state === 'missing' || (page.state === 'starting' && page.live) ? page.state : null;
}

interface PageProps {
    endpointId: string;
    run: string;
    view: BrowserRunView;
    page: RunPage;
    watching: boolean;
    /* A page of this run is open large. */
    covered: boolean;
}

/* The picture of a page, which opens large on a click. */
function PageButton({ endpointId, run, view, page, watching, covered, className }: PageProps & { className: string }) {
    const { t } = useTranslation('browser-runs');

    if (page.state === 'missing') {
        return <PagePicture endpointId={endpointId} run={run} sessionId={null} page={page.id} width={TILE_PICTURE_PX} watching={false} className={className} />;
    }

    return (
        <button
            type="button"
            aria-label={t('card.enlarge', { page: pageLabel(page.id) })}
            className={clsx(className, 'flex cursor-zoom-in overflow-hidden focus-visible:outline-2 focus-visible:outline-accent-on-surface')}
            onClick={() =>
                enlargePage({
                    run,
                    endpointId,
                    address: view.address,
                    pages: view.pages.filter((other) => tileNote(other) === null || other.live),
                    page: pageKey(page)
                })
            }
        >
            <PagePicture
                endpointId={endpointId}
                run={run}
                sessionId={page.sessionId}
                page={page.id}
                width={TILE_PICTURE_PX}
                watching={watching && page.live && !page.loading}
                covered={covered}
                className="size-full"
            />
        </button>
    );
}

/* One of several pages, with the browser it is and how far it got under it. */
function PageTile(props: PageProps) {
    const { t } = useTranslation('browser-runs');
    const { page } = props;
    const note = tileNote(page);

    return (
        <div className="flex min-w-0 flex-col gap-1">
            <PageButton {...props} className="h-36 w-full rounded-md" />
            <span className={clsx('flex min-w-0 items-baseline gap-1.5', page.state === 'failed' && 'text-status-error')}>
                <span className="truncate">{pageLabel(page.id)}</span>
                <span className="shrink-0 tabular-nums">{note !== null ? t(`card.page.${note}`) : page.total === 0 ? '' : `${page.done}/${page.total}`}</span>
            </span>
        </div>
    );
}

interface LineListProps {
    steps: readonly ToolRunStep[];
    lines: ReadonlyMap<string, readonly RunLine[]>;
    /* The lines before this one stay out. */
    first: number;
    /* An open card shows a thought whole, and the other work of the agent as the thread draws it. */
    expanded: boolean;
}

/* What the browser did, the lines of one call together, with what the agent said before them and everything between them once the card is open. */
function LineList({ steps, lines, first, expanded }: LineListProps) {
    const { t } = useTranslation('browser-runs');
    const starts = new Map<string, number>();
    let count = 0;

    for (const [id, own] of lines) {
        starts.set(id, count);
        count += own.length;
    }

    // Per step where the lines after it start, or the end for one with none after it.
    const nextStarts: number[] = [];
    let next = count;

    for (let i = steps.length - 1; i >= 0; i--) {
        nextStarts[i] = next;
        next = starts.get(steps[i]!.id) ?? next;
    }

    return (
        <ul className="flex min-w-0 flex-col">
            {steps.map((step, index) => {
                if (step.kind === 'aside') {
                    if (expanded) {
                        return (
                            <li key={step.id} className="py-1">
                                {step.content}
                            </li>
                        );
                    }

                    return nextStarts[index]! < first || step.said === null ? null : (
                        <li key={step.id} className="line-clamp-2 wrap-anywhere text-text">
                            {step.said}
                        </li>
                    );
                }

                if (step.kind === 'thought') {
                    return first === 0 && step.text !== '' ? (
                        <li
                            key={step.id}
                            data-find-item={step.id}
                            data-find-field="text"
                            className={expanded ? 'text-text-faint' : 'line-clamp-2 text-text-faint'}
                        >
                            {step.text}
                        </li>
                    ) : null;
                }

                const start = starts.get(step.id) ?? 0;
                const own = (lines.get(step.id) ?? []).filter((_line, i) => start + i >= first);

                return own.length === 0 ? null : (
                    <li key={step.id} data-find-item={step.id} data-find-field="summary">
                        {own.map((line, i) => (
                            <p key={i} className={clsx('wrap-anywhere', line.state === 'failed' && 'text-status-error')}>
                                {runLine(t, line)}
                            </p>
                        ))}
                    </li>
                );
            })}
        </ul>
    );
}

function Controls({ endpointId, open }: { endpointId: string; open: readonly BrowserRunSession[] }) {
    const { t } = useTranslation('browser-runs');
    const ids = open.map((session) => session.sessionId);
    const paused = open.some((session) => session.paused);

    return (
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <Button size="xs" variant={paused ? 'primary' : 'secondary'} onClick={() => pressBrowserRuns(endpointId, ids, paused ? 'resume' : 'pause')}>
                {t(paused ? 'card.resume' : 'card.pause')}
            </Button>
            <Button size="xs" variant="danger-outline" onClick={() => pressBrowserRuns(endpointId, ids, 'stop')}>
                {t('card.stop')}
            </Button>
        </div>
    );
}

/*
 * What an agent did in headless browsers of its own in one stretch of a turn, with what it said and did besides. The last one of the chat shows its
 * pages live while it is at work, one beside the words and several in a row, and has the buttons to hold or stop them.
 */
export function BrowserRunCard({ scopeId: endpointId, chatId, steps, latest, wentOn, expanded, onToggle }: RunPartCardProps) {
    const { t } = useTranslation('browser-runs');
    const sessions = useNodeBrowserRuns(endpointId, chatId);
    const approvals = useNodeBrowserRunApprovals(endpointId, chatId);
    const working = useChats((state) => state.statusByKey[endpointKey(endpointId, chatId)]?.info.status === 'running');
    const lastId = steps.at(-1)?.id ?? '';
    const ofThisTurn = useChatRow(chatId, (row) => row !== undefined && row.structure[lastId]?.turnId === row.info.activeTurnId);
    const machine = useEndpointLabel(endpointId) ?? localEndpointLabel();
    const streams = useServers((state) => state.byEndpoint[endpointId]?.streamingAllowed !== false);
    const films = useMachineAnswers(endpointId, 'browserRun.watch');

    const run = `${endpointId}\n${chatId}\n${steps[0]?.id ?? ''}`;
    const enlarged = useEnlarged(run);
    const view = readBrowserRun(steps, latest ? sessions : []);
    const { open, pages, now } = view;
    const asks = open.some((session) => approvals.some((approval) => approval.sessionId === session.sessionId));
    const paused = open.some((session) => session.paused);
    const called = steps.some((step) => step.kind === 'call' && step.state === 'running');
    // A session outlives the turn for its next call. Then nothing moves and the card reads as done, unless the person holds it, and what a later turn does elsewhere is not its work.
    const inTurn = open.length > 0 && working && ofThisTurn;
    const atWork = latest && (called || paused || asks || (inTurn && !wentOn) || open.some((session) => session.busy));
    // The large page has a stream of its own, and the small ones stand still under it.
    const watching = atWork && films && streams && !enlarged;

    // The card that asks for a yes stands under the large page, which must not come back by itself after the answer.
    const closes = latest && asks && enlarged;

    useEffect(() => {
        if (closes) {
            browserRunDialog.set(null);
        }
    }, [closes]);

    const lines = [...view.lines.values()].flat();
    const asides = steps.filter((step) => step.kind === 'aside');
    const others = asides.reduce((sum, aside) => sum + aside.calls, 0);
    const failed = view.failed + asides.reduce((sum, aside) => sum + aside.failed, 0);
    const single = pages.length === 1 ? pages[0]! : null;
    const props = { endpointId, run, view, watching, covered: enlarged };

    const pictures =
        single !== null ? null : (
            <div className="my-1 grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-2">
                {pages.map((page) => (
                    <PageTile key={pageKey(page)} {...props} page={page} />
                ))}
            </div>
        );
    const picture = single !== null && <PageButton key={pageKey(single)} {...props} page={single} className="h-20 w-32 shrink-0 rounded-md" />;
    const count =
        single === null || single.total === 0 || tileNote(single) !== null ? null : <span className="tabular-nums">{`${single.done}/${single.total}`}</span>;
    const absent = pages.length > 0 && pages.every((page) => page.state === 'missing');
    // WebKit comes with Ruimte itself, so a person has nothing to install for it.
    const installable = [...new Set(pages.map((page) => page.id.split('@', 1)[0]!))].filter((browser) => browser !== 'webkit').map(pageLabel);

    if (!atWork) {
        const counts = [t('card.count', { count: lines.length }), ...(others === 0 ? [] : [t('card.others', { count: others })])].join(', ');

        return (
            <RunCard
                picture={picture}
                name={view.address ?? t('card.label')}
                detail={absent ? t('card.page.missing') : view.stopped ? t('card.stopped') : counts}
                side={failed === 0 ? undefined : <span className="text-status-error tabular-nums">{t('card.failedCount', { count: failed })}</span>}
                open={expanded}
                onToggle={lines.length > 1 || steps.length > 1 ? onToggle : null}
            >
                {pictures}
                {absent && installable.length > 0 && <p>{t('card.missing', { machine, browsers: installable.join(', ') })}</p>}
                {absent && installable.length === 0 && <p>{t('card.missingWebkit')}</p>}
                <LineList steps={steps} lines={view.lines} first={expanded ? 0 : lines.length - 1} expanded={expanded} />
                {inTurn && <Controls endpointId={endpointId} open={open} />}
            </RunCard>
        );
    }

    const first = expanded ? 0 : Math.max(0, lines.length - TAIL);
    const { mark, detail }: { mark: ReactNode; detail: ReactNode } = asks
        ? { mark: <Icon icon={CirclePause} size={14} className="text-status-needs-you" />, detail: t('card.permission') }
        : paused
          ? { mark: <Icon icon={Pause} size={14} />, detail: t('card.paused') }
          : { mark: <Spinner size={14} className="text-status-running" />, detail: now === null ? t('card.thinking') : runLine(t, now) };

    return (
        <RunCard
            label={t('card.label')}
            picture={picture}
            mark={mark}
            name={view.address ?? t('card.label')}
            detail={detail}
            side={
                <>
                    {count}
                    {steps[0] !== undefined && <Elapsed since={steps[0].createdAt} />}
                </>
            }
            open={expanded}
            onToggle={asides.length > 0 || lines.length > TAIL ? onToggle : null}
        >
            {pictures}
            {!films ? <p>{t('card.older', { machine })}</p> : !streams && <p>{t('card.off', { machine })}</p>}
            {first > 0 && <p className="text-text-faint tabular-nums">{t('card.earlier', { count: first })}</p>}
            {(lines.length > 0 || (expanded && asides.length > 0)) && <LineList steps={steps} lines={view.lines} first={first} expanded={expanded} />}
            {open.length > 0 && <Controls endpointId={endpointId} open={open} />}
        </RunCard>
    );
}
