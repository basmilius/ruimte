import { Button, ErrorBoundary, Flyout, Icon, IconButton, Menu, Pill, ScrollArea, SectionLabel, Segmented, Separator, Spinner } from '@adecore/ui';
import { formatClock, formatDuration } from '@adecore/ui/format';
import { isDeclined, type RoutineEntry, type RoutineRun } from '@ruimte/contracts';
import clsx from 'clsx';
import i18next from 'i18next';
import { ChevronDown, ChevronUp, CircleX, Clock, Hand, Maximize2, MessageCircle, MoreHorizontal, Play, Square, SquareArrowOutUpRight, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArtifactView } from '@/output/ArtifactView';
import { openArtifactFrom } from '@/output/open-in-project';
import { dayOf } from '@/routines/days';
import { LookIcon } from '@/routines/look';
import { ResultPreview } from '@/routines/ResultPreview';
import { fixInChat, runRoutineNow, stopRun } from '@/routines/routine-commands';
import { RoutineKindIcon } from '@/routines/RoutineKindIcon';
import { RoutineMenuItems } from '@/routines/RoutineMenu';
import { RoutineSettings } from '@/routines/RoutineSettings';
import { dayTitle, isLive, momentWords, needOf, newestRun, routineKey, type RoutineItem, type RowClock } from '@/routines/rows';
import { lookOfRun } from '@/routines/run-looks';
import { useRunText } from '@/routines/run-text';
import { RunConversation } from '@/routines/RunConversation';
import { useScheduleWords } from '@/routines/schedule-words';
import { SeesFailure } from '@/routines/SeesFailure';
import { runWords } from '@/routines/words';
import { useProject } from '@/state/project';
import { lastFailure, useRoutineFailures } from '@/state/routine-failures';
import { changeRoutineCard, closeRoutineCard, showStartedRun, type RoutineCard, type RoutineMoment, type RoutineTab } from '@/state/routines-panel';
import { FileToolbarSlotProvider, fixedSlot } from '@/surface/panels/file-toolbar-slot';
import { useMachineAnswers } from '@/transport/features';

/* The earlier runs the card lists; the window has all of them. */
const EARLIER = 3;

interface RoutineCardBodyProps {
    item: RoutineItem;
    card: RoutineCard;
    clock: RowClock;

    /* The rows the panel has before and after this one, null at its ends. */
    onPrevious: (() => void) | null;
    onNext: (() => void) | null;

    onRemove(): void;
}

interface RunView {
    endpointId: string;
    entry: RoutineEntry;
    run: RoutineRun;
    clock: RowClock;
}

async function runAndShow(endpointId: string, entry: RoutineEntry): Promise<void> {
    const runId = await runRoutineNow(endpointId, entry);

    if (runId !== null) {
        showStartedRun({ endpointId, projectId: entry.projectId, routineId: entry.routine.id }, runId);
    }
}

/* The run a card is about; null for a time still to come. */
function runOfCard(entry: RoutineEntry, { moment }: RoutineCard): RoutineRun | null {
    if (moment === 'next') {
        return null;
    }

    const named = moment === 'newest' ? undefined : entry.runs.find(({ runId }) => runId === moment.runId);

    return named ?? newestRun(entry);
}

/* Whether a person still has to say if the routine may run as it stands. */
function asksApproval(entry: RoutineEntry): boolean {
    return entry.held !== undefined || isDeclined(entry);
}

/* What there is to see of a run, the one that suits it first. `delivered` is whether the card has a result to show. */
function tabsOf(
    entry: RoutineEntry,
    run: RoutineRun | null,
    moment: RoutineMoment,
    { expanded, delivered }: { expanded: boolean; delivered: boolean }
): [RoutineTab, ...RoutineTab[]] {
    if (run === null) {
        return ['settings'];
    }

    const asks = asksApproval(entry);
    const look = lookOfRun(run);

    // The routine itself is what waits, and not the run it had before it changed.
    if (asks && moment === 'newest' && look !== 'waiting') {
        return run.chatId === undefined ? ['settings', 'result'] : ['settings', 'result', 'chat'];
    }

    const settings: RoutineTab[] = expanded || asks ? ['settings'] : [];

    if (run.chatId === undefined) {
        return ['result', ...settings];
    }

    const told = delivered || look === 'failed' || look === 'limit' || look === 'stopped';

    // A run that asks something is answered in its conversation, whatever it delivered before.
    if (look === 'waiting' || !told) {
        return delivered || expanded ? ['chat', 'result', ...settings] : ['chat', ...settings];
    }

    return ['result', 'chat', ...settings];
}

const TAB_ORDER: readonly RoutineTab[] = ['result', 'chat', 'settings'];

/* A routine and one of its runs: a card beside the panel, or a window over the whole page with all of its runs. One tree for both, so its chat stays as it is. */
export function RoutineCardBody({ item, card, clock, onPrevious, onNext, onRemove }: RoutineCardBodyProps) {
    const { t } = useTranslation('routines');
    const { endpointId, entry, rev } = item;
    const { expanded } = card;
    const run = runOfCard(entry, card);
    const [pinned, setPinned] = useState<{ runId: string; versionId: string } | null>(null);
    const [slot, setSlot] = useState<HTMLElement | null>(null);
    const artifactId = run?.artifactId ?? entry.artifactId;
    const versionId = pinned !== null && pinned.runId === run?.runId ? pinned.versionId : run?.versionId;
    const tabs = tabsOf(entry, run, card.moment, { expanded, delivered: versionId !== undefined });
    const tab = card.tab !== null && tabs.includes(card.tab) ? card.tab : tabs[0];
    const pin = (next: string | null): void => setPinned(next === null || run === null ? null : { runId: run.runId, versionId: next });
    const failure = lastFailure(entry);
    const earlier = run === null ? [] : entry.runs.filter((candidate) => candidate.state !== 'skipped' && candidate.at < run.at).slice(0, EARLIER);
    const version = artifactId !== undefined && versionId !== undefined ? { artifactId, versionId } : null;

    const body =
        tab === 'chat' && run?.chatId !== undefined ? (
            <RunConversation
                key={run.chatId}
                endpointId={endpointId}
                run={run}
                chatId={run.chatId}
                fill={expanded}
                artifactId={artifactId}
                onVersion={(clicked) => {
                    pin(clicked);
                    changeRoutineCard({ tab: 'result' });
                }}
            />
        ) : tab === 'result' && run !== null ? (
            <RunOutcome endpointId={endpointId} entry={entry} run={run} clock={clock} version={version} expanded={expanded} slot={slot} onPin={pin} />
        ) : (
            <ScrollArea className="min-h-0 grow" viewportClassName={expanded ? 'px-6 py-5' : 'p-4'}>
                <RoutineSettings endpointId={endpointId} entry={entry} rev={rev} timeZone={clock.timeZone} edit={expanded} />
            </ScrollArea>
        );

    const picker = tabs.length > 1 && (
        <Segmented
            label={t('card.show')}
            size="sm"
            value={tab}
            onValueChange={(next) => changeRoutineCard({ tab: next })}
            options={TAB_ORDER.filter((candidate) => tabs.includes(candidate)).map((candidate) => ({
                id: candidate,
                label: t(candidate === 'result' && entry.routine.kind !== 'agent' ? 'card.output' : `card.${candidate}`)
            }))}
        />
    );

    return (
        <>
            {failure !== null && failure.runId === run?.runId && (
                <SeesFailure key={`${routineKey(item)}/${failure.runId}`} endpointId={endpointId} entry={entry} />
            )}
            <CardHeader item={item} run={run} expanded={expanded} clock={clock} onPrevious={onPrevious} onNext={onNext} onRemove={onRemove} />
            <div className="flex min-h-0 grow">
                {expanded && entry.runs.length > 0 && <AllRuns item={item} run={run} clock={clock} />}
                <div className="flex min-h-0 min-w-0 grow flex-col">
                    {(picker || (expanded && run !== null && tab !== 'settings')) && (
                        <div className={clsx('flex shrink-0 items-center gap-2', expanded ? 'h-12 px-6' : 'px-4 pt-3')}>
                            {picker}
                            <span className="grow" />
                            {expanded && run !== null && tab !== 'settings' && (
                                <span className="truncate text-xs text-text-muted">{tookWords(run, clock, tab === 'chat')}</span>
                            )}
                            {expanded && tab === 'result' && version !== null && (
                                <>
                                    <span ref={setSlot} className="flex shrink-0 items-center gap-1" />
                                    <IconButton
                                        icon={SquareArrowOutUpRight}
                                        size="sm"
                                        label={t('detail.openInOutput')}
                                        onClick={() => {
                                            closeRoutineCard();
                                            void openArtifactFrom(
                                                { endpointId, projectId: entry.projectId },
                                                version.artifactId,
                                                entry.routine.title,
                                                version.versionId
                                            );
                                        }}
                                    />
                                </>
                            )}
                        </div>
                    )}
                    <ErrorBoundary label={t('detail.runFailed')} resetKeys={[run?.runId ?? null, tab]} className="flex min-h-0 grow flex-col">
                        {body}
                    </ErrorBoundary>
                    {!expanded && tab === 'result' && earlier.length > 0 && (
                        <section className="shrink-0 px-2 pb-2" aria-label={t('card.earlier')}>
                            <SectionLabel render={<h3 />} className="px-2 pt-3 pb-1">
                                {t('card.earlier')}
                            </SectionLabel>
                            {earlier.map((candidate) => (
                                <RunLine key={candidate.runId} endpointId={endpointId} entry={entry} run={candidate} clock={clock} words />
                            ))}
                        </section>
                    )}
                </div>
            </div>
            {!expanded && <CardFooter item={item} clock={clock} />}
        </>
    );
}

interface CardHeaderProps extends Omit<RoutineCardBodyProps, 'card'> {
    run: RoutineRun | null;
    expanded: boolean;
}

function CardHeader({ item, run, expanded, clock, onPrevious, onNext, onRemove }: CardHeaderProps) {
    const { t } = useTranslation('routines');
    const { endpointId, entry } = item;
    const schedule = useScheduleWords(endpointId, entry.routine.schedule, clock.timeZone);
    const seen = useRoutineFailures((state) => state.seen[endpointId]);
    const need = needOf(entry, seen);
    const stops = useMachineAnswers(endpointId, 'routine.stop');
    const going = run !== null && isLive(run) ? run : null;
    const asks = asksApproval(entry);

    return (
        <header className={clsx('flex shrink-0 items-center gap-1 border-b border-border pr-2 pl-4', expanded ? 'h-12' : 'h-11')}>
            <span className="mr-1 flex min-w-0 items-center gap-2">
                <RoutineKindIcon routine={entry.routine} />
                <Flyout.Title className="truncate text-sm font-semibold text-text">{entry.routine.title}</Flyout.Title>
                {expanded && need !== null && (
                    <Pill tone={need.kind === 'failed' ? 'error' : 'needsYou'} icon={<Icon icon={need.kind === 'failed' ? CircleX : Hand} size={12} />}>
                        {t(need.kind === 'failed' ? 'looks.failed' : 'panel.needsYou')}
                    </Pill>
                )}
                <span className={clsx('text-xs text-text-muted tabular-nums', expanded ? 'truncate' : 'shrink-0')}>
                    {expanded ? schedule : run !== null ? whenWords(run.at, clock) : asks ? null : t('card.next')}
                </span>
            </span>
            <span className="grow" />
            {expanded && (
                <>
                    <IconButton icon={ChevronUp} size="sm" label={t('card.previous')} disabled={onPrevious === null} onClick={() => onPrevious?.()} />
                    <IconButton icon={ChevronDown} size="sm" label={t('card.following')} disabled={onNext === null} onClick={() => onNext?.()} />
                    <Separator />
                </>
            )}
            {going !== null && stops ? (
                <IconButton icon={Square} size="sm" label={t('card.stop')} onClick={() => void stopRun(endpointId, going)} />
            ) : (
                entry.approved && <IconButton icon={Play} size="sm" label={t('actions.runNow')} onClick={() => void runAndShow(endpointId, entry)} />
            )}
            <Menu.Root>
                <IconButton icon={MoreHorizontal} size="sm" label={t('actions.more')} render={<Menu.Trigger />} />
                <Menu.Popup align="end">
                    <RoutineMenuItems endpointId={endpointId} entry={entry} onRemove={onRemove} />
                </Menu.Popup>
            </Menu.Root>
            {!expanded && <IconButton icon={Maximize2} size="sm" label={t('card.openWindow')} onClick={() => changeRoutineCard({ expanded: true })} />}
            <IconButton icon={X} size="sm" label={t('card.close')} render={<Flyout.Close />} />
        </header>
    );
}

/* `Today 14:02`, `Mon 4 Jan 09:00`. */
function whenWords(at: number, clock: RowClock): string {
    return `${dayTitle(dayOf(at, clock.timeZone), clock)} ${formatClock(at, clock.timeZone)}`;
}

/* When a routine goes on, or why it does not. */
function nextWords(entry: RoutineEntry, clock: RowClock): string {
    if (isDeclined(entry)) {
        return i18next.t('routines:row.declined');
    }

    if (entry.held !== undefined) {
        return i18next.t('routines:row.held');
    }

    if (entry.local.pausedAt !== undefined) {
        return i18next.t('routines:row.paused');
    }

    const run = newestRun(entry);

    if (run?.state === 'limit' && run.limitUntil !== undefined) {
        return i18next.t('routines:card.goesOnAt', { time: momentWords(run.limitUntil, clock) });
    }

    return entry.next === null ? i18next.t('routines:row.ended') : i18next.t('routines:row.next', { time: momentWords(entry.next, clock) });
}

function CardFooter({ item: { endpointId, entry }, clock }: { item: RoutineItem; clock: RowClock }) {
    const schedule = useScheduleWords(endpointId, entry.routine.schedule, clock.timeZone);

    return (
        <footer className="flex h-10 shrink-0 items-center gap-3 border-t border-border px-4 text-xs text-text-muted">
            <span className="min-w-0 shrink truncate">{schedule}</span>
            <span className="ml-auto max-w-3/5 shrink-0 truncate tabular-nums">{nextWords(entry, clock)}</span>
        </footer>
    );
}

/* `Took 8 minutes, v5`, or how the run stands while it is not over. `versioned` is off beside a picker that names the version itself. */
function tookWords(run: RoutineRun, clock: RowClock, versioned: boolean): string {
    if (run.endedAt === undefined || run.state === 'limit') {
        return runWords(run, clock.timeZone);
    }

    const duration = formatDuration(Math.max(0, run.endedAt - run.at));

    return run.versionNumber === undefined || !versioned
        ? i18next.t('routines:card.took', { duration })
        : i18next.t('routines:card.tookVersion', { duration, number: run.versionNumber });
}

interface RunOutcomeProps extends RunView {
    version: { artifactId: string; versionId: string } | null;
    expanded: boolean;
    slot: HTMLElement | null;
    onPin(versionId: string | null): void;
}

/* What a run came to: what it delivered, or why it did not. */
function RunOutcome({ endpointId, entry, run, clock, version, expanded, slot, onPin }: RunOutcomeProps) {
    const notice = (
        <RunNotice
            endpointId={endpointId}
            entry={entry}
            run={run}
            clock={clock}
            delivered={version !== null}
            className={expanded ? 'px-6 pt-3' : 'px-4 pt-4'}
        />
    );

    if (version === null) {
        return <div className={expanded ? 'pb-6' : 'pb-4'}>{notice}</div>;
    }

    if (!expanded) {
        return (
            <ScrollArea className="min-h-0 grow">
                {notice}
                <ResultPreview
                    key={version.versionId}
                    endpointId={endpointId}
                    artifactId={version.artifactId}
                    versionId={version.versionId}
                    onExpand={() => changeRoutineCard({ expanded: true })}
                />
            </ScrollArea>
        );
    }

    return (
        <>
            {notice}
            <FileToolbarSlotProvider value={fixedSlot(slot)}>
                <div className="flex min-h-0 grow flex-col">
                    <ArtifactView artifactId={version.artifactId} pin={{ version: version.versionId, set: onPin }} inItsRoutine />
                </div>
            </FileToolbarSlotProvider>
        </>
    );
}

/* What a person should know of a run besides what it delivered. Nothing for one that ended well. */
function RunNotice({ endpointId, entry, run, clock, delivered, className }: RunView & { delivered: boolean; className: string }) {
    const { t } = useTranslation('routines');
    const look = lookOfRun(run);

    switch (look) {
        case 'running':
            return (
                <p className={clsx('flex items-center gap-2 text-sm text-text-muted', className)}>
                    <Spinner size={14} />
                    {runWords(run, clock.timeZone)}
                </p>
            );
        case 'limit':
            return (
                <div className={clsx('flex flex-col gap-1', className)}>
                    <h3 className="text-base font-semibold text-text">{t('run.limit')}</h3>
                    <p className="text-sm text-text-muted">
                        {run.limitUntil === undefined ? t('card.limitWaits') : t('card.limitGoesOn', { time: momentWords(run.limitUntil, clock) })}
                    </p>
                </div>
            );
        case 'failed':
            return <FailedRun endpointId={endpointId} entry={entry} run={run} clock={clock} className={className} />;
        default:
            return delivered && look !== 'stopped' ? null : (
                <div className={clsx('flex flex-col gap-1', className)}>
                    <h3 className="text-base font-semibold text-text">{runWords(run, clock.timeZone)}</h3>
                    {!delivered && <p className="text-sm text-text-muted">{t('card.noResult')}</p>}
                </div>
            );
    }
}

function FailedRun({ endpointId, entry, run, clock, className }: RunView & { className: string }) {
    const { t } = useTranslation('routines');
    const own = useProject((s) => s.current?.projectId === entry.projectId);
    const text = useRunText(endpointId, run, entry.artifactId);
    // An agent's chat is where its failure is talked over already.
    const fixes = own && entry.routine.kind !== 'agent';

    return (
        <div className={clsx('flex flex-col gap-3', className)}>
            <h3 className="text-base font-semibold break-words text-text">{run.error || text?.line || runWords(run, clock.timeZone)}</h3>
            <div className="flex items-center gap-1.5">
                <Button size="sm" variant="secondary" disabled={!entry.approved} onClick={() => void runAndShow(endpointId, entry)}>
                    <Icon icon={Play} size={14} />
                    {t('card.runAgain')}
                </Button>
                {fixes && (
                    <Button
                        size="sm"
                        onClick={() => {
                            closeRoutineCard();
                            void fixInChat(entry.routine, run, text?.tail ?? null);
                        }}
                    >
                        <Icon icon={MessageCircle} size={14} />
                        {t('card.fixInChat')}
                    </Button>
                )}
            </div>
        </div>
    );
}

/* Every run of the routine beside the one shown, with its coming time on top. */
function AllRuns({ item: { endpointId, entry }, run, clock }: { item: RoutineItem; run: RoutineRun | null; clock: RowClock }) {
    const { t } = useTranslation('routines');

    return (
        <ScrollArea className="w-52 shrink-0 border-r border-border" viewportClassName="flex flex-col p-2" render={<nav />} aria-label={t('card.runs')}>
            <span className="flex items-center gap-2 px-2 py-1.5 text-xs text-text-muted tabular-nums">
                <Icon icon={Clock} size={14} className="shrink-0" />
                <span className="truncate">{nextWords(entry, clock)}</span>
            </span>
            {entry.runs.map((candidate) => (
                <RunLine key={candidate.runId} endpointId={endpointId} entry={entry} run={candidate} clock={clock} picked={candidate.runId === run?.runId} />
            ))}
        </ScrollArea>
    );
}

/* `words` says how it went beside the time, where there is room for it. */
function RunLine({ endpointId, entry, run, clock, picked = false, words = false }: RunView & { picked?: boolean; words?: boolean }) {
    const { t } = useTranslation('routines');
    const text = useRunText(endpointId, run, entry.artifactId, words);
    const look = lookOfRun(run);

    return (
        <button
            type="button"
            aria-current={picked ? 'true' : undefined}
            className={clsx(
                'flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                picked ? 'bg-surface-active' : 'hover:bg-surface-hover'
            )}
            onClick={() => changeRoutineCard({ moment: { runId: run.runId }, tab: null })}
        >
            <LookIcon look={look} size={14} />
            {!words && <span className="sr-only">{t(`looks.${look}`)}</span>}
            <span className={clsx('shrink-0 truncate text-text tabular-nums', words && 'w-36')}>
                {dayTitle(dayOf(run.at, clock.timeZone), clock)} <span className="text-text-muted">{formatClock(run.at, clock.timeZone)}</span>
            </span>
            {words && <span className="min-w-0 grow truncate text-xs text-text-muted">{text?.line ?? runWords(run, clock.timeZone)}</span>}
        </button>
    );
}
