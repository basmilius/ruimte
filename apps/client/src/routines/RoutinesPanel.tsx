import { Button, DayStrip, EmptyState, Icon, IconButton, NowLine, ScrollArea, Segmented, Select, useNow } from '@adecore/ui';
import { formatClock, formatDateTime } from '@adecore/ui/format';
import { CalendarDays, CircleAlert, Clock, Package, Plus } from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { dayAfter, dayOf, startOfDay } from '@/routines/days';
import { closeRoutineForm, openRoutineForm, useRoutineForm, useRoutineFormRequest, type RoutineFormRequest } from '@/routines/form-state';
import { lastOpenedProject, takesRoutines } from '@/routines/new-routine';
import { forgetOlderRuns, retryOlderRuns, useOlderRuns, useWithOlderRuns } from '@/routines/older-runs';
import { runRoutineNow } from '@/routines/routine-commands';
import { useRoutineList, type MachineRoutines } from '@/routines/routine-list';
import { RoutineFlyout } from '@/routines/RoutineFlyout';
import { RemoveRoutineDialog } from '@/routines/RoutineMenu';
import { ResultSections, RoutineRowButton, RoutineSections, type RowActions } from '@/routines/RoutineRows';
import {
    dayMarks,
    dayRows,
    dayTitle,
    itemsOf,
    newestRun,
    nextSections,
    RESULT_DAYS,
    resultSections,
    type RoutineItem,
    type RoutineRow,
    type RowClock
} from '@/routines/rows';
import { stepRow } from '@/routines/step-row';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpoints } from '@/state/endpoints';
import { isThisMachine } from '@/state/local-machine';
import { useCurrentProjectKey, useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { useRoutineFailures } from '@/state/routine-failures';
import {
    closeRoutineCard,
    openRoutineCard,
    setRoutinesDay,
    setRoutinesScope,
    setRoutinesView,
    useRoutineCard,
    useRoutinesPanel,
    useRoutinesPanelShown,
    type RoutineCard,
    type RoutineMoment
} from '@/state/routines-panel';
import { PanelHeaderActions, PanelHeaderSlot } from '@/surface/PanelHeaderSlot';
import { useConnections } from '@/transport/status';
import { RoutinesScene } from '@/ui/EmptyScenes';

const MINUTE_MS = 60_000;

/* How far the strip of days goes. A machine keeps every run, but nobody scrolls back a year a week at a time. */
const DAYS_BACK = 26 * 7;
const DAYS_AHEAD = 8 * 7;

/* The routines of the open project's machine, on the clock of that machine. */
export function RoutinesPanel() {
    const { t } = useTranslation('routines');
    const endpointId = useEndpointId();
    const projectId = useProject((state) => state.current?.projectId ?? null);
    const list = useRoutineList(endpointId);

    if (list === null) {
        return <EmptyState icon={CircleAlert}>{t('node.noRoutines')}</EmptyState>;
    }

    const result = list.status === 'ready' ? list.result : null;

    return (
        <RoutinesPanelBody
            status={list.status}
            machines={result === null ? [] : [{ endpointId, result }]}
            timeZone={result?.timeZone ?? 'UTC'}
            projectId={projectId}
        />
    );
}

interface RoutinesPanelBodyProps {
    status: 'loading' | 'ready' | 'failed';
    machines: readonly MachineRoutines[];

    /* The one every time is written in, except that of a schedule. */
    timeZone: string;

    /* The open project; null on Home, where the panel shows every one. */
    projectId: string | null;

    /* Over the routines, what is missing from them. */
    notice?: ReactNode;
}

export function RoutinesPanelBody({ status, machines, timeZone, projectId, notice }: RoutinesPanelBodyProps) {
    const { t } = useTranslation('routines');
    const view = useRoutinesPanel((state) => state.view);
    const pickedDay = useRoutinesPanel((state) => state.day);
    const scope = useRoutinesPanel((state) => state.scope);
    const ownEndpointId = useEndpointId();
    const seen = useRoutineFailures((state) => state.seen);
    const shown = useRoutinesPanelShown();
    const over = useCurrentProjectKey();
    const card = useRoutineCard();
    const request = useRoutineFormRequest();
    const [root, setRoot] = useState<HTMLDivElement | null>(null);
    const [plus, setPlus] = useState<HTMLButtonElement | null>(null);
    const [openRow, setOpenRow] = useState<HTMLElement | null>(null);
    const [removing, setRemoving] = useState<RoutineItem | null>(null);
    const [inView, setInView] = useState<readonly [string, string] | null>(null);
    const byKeyboard = useRef(false);

    const clock: RowClock = { now: useNow(MINUTE_MS), timeZone };
    const today = dayOf(clock.now, timeZone);
    const day = pickedDay ?? today;
    const everywhere = projectId === null || scope === 'all';
    const shownDays = view === 'week' ? [day] : [today, dayAfter(today, 1 - RESULT_DAYS)];
    const older = useOlderRuns(view === 'next' ? [] : machines, shownDays, view === 'week' ? (inView ?? []) : [], timeZone, clock.now);
    const listed = itemsOf(machines, null);
    const all = useWithOlderRuns(listed);
    const inScope = ({ entry }: RoutineItem): boolean => everywhere || entry.projectId === projectId;
    const items = all.filter(inScope);
    const start = useNewRequest(machines, projectId, everywhere);

    // Without the older runs a person looked up, which the dot on the clock knows nothing of.
    const next = nextSections(listed, (endpointId) => seen[endpointId], clock, inScope);
    const sections = view === 'next' ? next : [];
    const results = view === 'results' ? resultSections(items, clock) : [];
    const ofDay = view === 'week' ? dayRows(items, day, clock) : [];
    const rows: readonly RoutineRow[] = view === 'week' ? ofDay : (view === 'next' ? sections : results).flatMap((section): RoutineRow[] => section.rows);

    const item = card === null ? null : (all.find((candidate) => isOf(candidate, card)) ?? null);
    const open = request === null ? (card === null ? null : rowOfCard(rows, card)) : rowOfForm(rows, request);
    const at = open === null ? -1 : rows.indexOf(open);

    const openRowCard = (row: RoutineRow, expanded: boolean): void => {
        // The form stays until a person saves or cancels it.
        if (request !== null) {
            return;
        }

        openRoutineCard({
            endpointId: row.endpointId,
            projectId: row.entry.projectId,
            routineId: row.entry.routine.id,
            moment: momentOf(row),
            rowKey: row.key,
            expanded
        });
    };

    const stepTo = (row: RoutineRow | undefined): (() => void) | null => (row === undefined ? null : () => openRowCard(row, card?.expanded ?? false));

    const actions: RowActions = {
        press(row, { expanded, keyboard }) {
            if (request !== null) {
                return;
            }

            if (row.key === open?.key) {
                closeRoutineCard();

                return;
            }

            byKeyboard.current = keyboard;
            openRowCard(row, expanded);
        },
        expand: (row) => openRowCard(row, true),
        async run(row) {
            const runId = await runRoutineNow(row.endpointId, row.entry);

            if (runId !== null) {
                const { endpointId, entry } = row;
                openRoutineCard({ endpointId, projectId: entry.projectId, routineId: entry.routine.id, moment: { runId }, rowKey: null, expanded: false });
            }
        },
        remove: setRemoving
    };

    const walk = (event: KeyboardEvent<HTMLElement>): void => {
        const key = stepRow(event);
        const row = key === null ? undefined : rows.find((candidate) => candidate.key === key);

        if (row !== undefined && card !== null && row.key !== open?.key) {
            openRowCard(row, card.expanded);
        }
    };

    // In braces, since Chromium answers a promise here, which React would take for a cleanup.
    useEffect(() => {
        openRow?.scrollIntoView({ block: 'nearest' });
    }, [openRow]);

    // What stands beside the panel goes with it, and never comes back by itself.
    useEffect(() => {
        if (!shown) {
            closeOver(over);
        }
    }, [shown, over]);

    useEffect(() => () => closeOver(over), [over]);
    useEffect(() => forgetOlderRuns, []);

    const list = { clock, actions, projectId, openKey: open?.key ?? null, openRef: setOpenRow };
    const empty = status === 'ready' && items.length === 0 && next.length === 0;

    return (
        <div ref={setRoot} className="flex min-h-0 grow flex-col">
            <PanelHeaderSlot>
                {projectId !== null && <ScopeSelect />}
                <PanelHeaderActions>
                    {start !== null && <IconButton ref={setPlus} icon={Plus} size="sm" label={t('actions.new')} onClick={() => openRoutineForm(start)} />}
                </PanelHeaderActions>
            </PanelHeaderSlot>
            {notice}
            {status !== 'ready' ? (
                <div className="grid grow place-items-center">
                    {status === 'loading' ? (
                        <EmptyState busy>{t('panel.loading')}</EmptyState>
                    ) : (
                        <EmptyState icon={CircleAlert}>{t('panel.failed')}</EmptyState>
                    )}
                </div>
            ) : empty ? (
                <div className="grid grow place-items-center p-6">
                    <EmptyState
                        scene={<RoutinesScene />}
                        title={t('panel.emptyTitle')}
                        action={
                            start !== null && (
                                <Button size="sm" variant="secondary" onClick={() => openRoutineForm(start)}>
                                    <Icon icon={Plus} size={14} />
                                    {t('actions.new')}
                                </Button>
                            )
                        }
                    >
                        {t('panel.empty')}
                    </EmptyState>
                </div>
            ) : (
                <>
                    <div className="shrink-0 px-2 pt-2">
                        <Segmented
                            fill
                            label={t('panel.views')}
                            value={view}
                            onValueChange={setRoutinesView}
                            options={[
                                { id: 'next', label: t('panel.next'), icon: Clock },
                                { id: 'week', label: t('panel.week'), icon: CalendarDays },
                                { id: 'results', label: t('panel.results'), icon: Package }
                            ]}
                        />
                    </div>
                    {view === 'week' && (
                        <>
                            <DayStrip
                                className="shrink-0 px-[7px] pt-3"
                                label={t('panel.days')}
                                value={day}
                                today={today}
                                min={dayAfter(today, -DAYS_BACK)}
                                max={dayAfter(today, DAYS_AHEAD)}
                                marks={dayMarks(items, timeZone)}
                                onValueChange={(next) => setRoutinesDay(next === today ? null : next)}
                                onVisibleChange={(first, last) => setInView([first, last])}
                            />
                            <DayHeading day={day} clock={clock} />
                        </>
                    )}
                    {/* Another list starts at its top again. */}
                    <ScrollArea key={view === 'week' ? day : view} className="min-h-0 grow" viewportClassName="px-2 pb-3">
                        {view !== 'next' && <OlderRunsNotice {...older} />}
                        <div className="flex flex-col" onKeyDown={walk}>
                            {view === 'next' && <RoutineSections sections={sections} {...list} />}
                            {view === 'results' &&
                                (results.length > 0 ? <ResultSections sections={results} {...list} /> : <NothingHere>{t('panel.noResults')}</NothingHere>)}
                            {view === 'week' &&
                                (ofDay.length > 0 ? (
                                    <DayList rows={ofDay} nowLine={day === today} {...list} />
                                ) : (
                                    !older.loading && <NothingHere>{t(day < today ? 'panel.nothingRan' : 'panel.nothingPlanned')}</NothingHere>
                                ))}
                        </div>
                    </ScrollArea>
                </>
            )}
            <RoutineFlyout
                shown={shown}
                beside={root?.closest('[data-surface="panel"]') ?? null}
                anchor={open === null ? (request === null ? null : plus) : openRow}
                clock={clock}
                request={request}
                formEndpointId={request?.endpointId ?? ownEndpointId}
                card={card}
                item={item}
                takeFocus={() => {
                    const takes = byKeyboard.current;
                    byKeyboard.current = false;

                    return takes;
                }}
                onPrevious={at < 1 ? null : stepTo(rows[at - 1])}
                onNext={at < 0 ? null : stepTo(rows[at + 1])}
                onRemove={setRemoving}
            />
            {removing !== null && (
                <RemoveRoutineDialog
                    endpointId={removing.endpointId}
                    entry={removing.entry}
                    rev={removing.rev}
                    open
                    onClose={() => setRemoving(null)}
                    onRemoved={closeRoutineCard}
                />
            )}
        </div>
    );
}

/* Closes the card and the form of one project, or of Home; the next one may have opened its own already. */
function closeOver(over: string | null): void {
    if (useRoutinesPanel.getState().card?.over === over) {
        closeRoutineCard();
    }

    if (useRoutineForm.getState().over === over) {
        closeRoutineForm();
    }
}

function isOf(
    { endpointId, entry }: RoutineItem,
    { endpointId: asked, projectId, routineId }: Pick<RoutineCard, 'endpointId' | 'projectId' | 'routineId'>
): boolean {
    return entry.routine.id === routineId && entry.projectId === projectId && (asked === undefined || asked === endpointId);
}

/* The row a card belongs to: the one it was opened from, the one of its run, or the first of its routine once that is gone. */
function rowOfCard(rows: readonly RoutineRow[], card: RoutineCard): RoutineRow | null {
    const own = rows.filter((row) => isOf(row, card));
    const { moment } = card;

    return (
        own.find(({ key }) => key === card.rowKey) ??
        own.find((row) => typeof moment !== 'string' && typeof row.moment !== 'string' && row.moment.runId === moment.runId) ??
        own[0] ??
        null
    );
}

function rowOfForm(rows: readonly RoutineRow[], { endpointId, projectId, editing }: RoutineFormRequest): RoutineRow | null {
    return editing === undefined ? null : (rows.find((row) => isOf(row, { endpointId, projectId, routineId: editing.routine.id })) ?? null);
}

/* The run by name, so the card stays on it once a newer one starts. */
function momentOf({ moment, entry }: RoutineRow): RoutineMoment {
    const run = moment === 'newest' ? newestRun(entry) : null;

    return moment !== 'newest' ? moment : run === null ? 'next' : { runId: run.runId };
}

/* Where a new routine starts: in the open project, or on Home in the one a person opened last. Null where no machine takes one. */
function useNewRequest(machines: readonly MachineRoutines[], projectId: string | null, everywhere: boolean): RoutineFormRequest | null {
    const projects = useProjectList((state) => state.projects);
    const endpoints = useEndpoints((state) => state.endpoints);
    const connections = useConnections();

    if (projectId !== null) {
        return { projectId, pickProject: everywhere };
    }

    const last = lastOpenedProject(
        projects,
        endpoints,
        machines.map(({ endpointId }) => endpointId).filter((endpointId) => takesRoutines(connections[endpointId]))
    );

    return last === null ? null : { endpointId: last.endpointId, projectId: last.summary.projectId, pickProject: true, pickMachine: true };
}

/* The project's routines or those of its whole machine, which is named only where it is another one, as the project switcher does. */
function ScopeSelect() {
    const { t } = useTranslation('routines');
    const scope = useRoutinesPanel((state) => state.scope);
    const endpointId = useEndpointId();
    const machine = useEndpoints((state) => state.endpoints.find(({ id }) => id === endpointId)?.label ?? '');
    const labelOf = (projects: string): string => (isThisMachine(endpointId) ? projects : t('filter.on', { projects, machine }));

    return (
        <Select
            size="sm"
            variant="ghost"
            className="max-w-48"
            label={t('filter.label')}
            value={scope}
            onValueChange={setRoutinesScope}
            items={[
                { value: 'project', label: labelOf(t('filter.thisProject')) },
                { value: 'all', label: labelOf(t('filter.all')) }
            ]}
        />
    );
}

/* `Today 4 January`, and only the day itself where no word stands for it. */
function DayHeading({ day, clock }: { day: string; clock: RowClock }) {
    const today = dayOf(clock.now, clock.timeZone);
    const near = [-1, 0, 1].some((days) => dayAfter(today, days) === day);

    return (
        <h3 className="flex shrink-0 items-baseline gap-2 px-4 pt-3 pb-1 text-sm">
            <span className="font-medium text-text">{dayTitle(day, clock)}</span>
            {near && (
                <span className="text-text-muted">
                    {formatDateTime(startOfDay(day, clock.timeZone), { day: 'numeric', month: 'long', timeZone: clock.timeZone })}
                </span>
            )}
        </h3>
    );
}

interface DayListProps {
    rows: readonly RoutineRow[];
    nowLine: boolean;
    clock: RowClock;
    actions: RowActions;
    projectId: string | null;
    openKey: string | null;
    openRef(element: HTMLElement | null): void;
}

/* A day in order of time, with the line of now between what ran and what comes. */
function DayList({ rows, nowLine, ...list }: DayListProps) {
    const { now, timeZone } = list.clock;
    // A run may start before the clock here ticks to its minute.
    const coming = rows.findIndex(({ at, icon }) => at > now && icon !== 'running');
    const line = nowLine && <NowLine className="my-1">{formatClock(now, timeZone)}</NowLine>;

    return (
        <>
            {rows.map((row, index) => (
                <Fragment key={row.key}>
                    {index === coming && line}
                    <RoutineRowButton row={row} timeAt="start" {...list} />
                </Fragment>
            ))}
            {coming < 0 && line}
        </>
    );
}

function NothingHere({ children }: { children: ReactNode }) {
    return <p className="px-6 pt-16 text-center text-sm text-text-muted">{children}</p>;
}

interface OlderRunsNoticeProps {
    loading: boolean;
    failed: boolean;
    outdated: readonly string[];
}

/* How it goes with the runs of the week in view that the list does not have. */
function OlderRunsNotice({ loading, failed, outdated }: OlderRunsNoticeProps) {
    const { t } = useTranslation('routines');
    const endpoints = useEndpoints((state) => state.endpoints);

    return (
        <>
            {loading && <p className="px-2 pt-2 text-xs text-text-muted">{t('panel.readingWeek')}</p>}
            {failed && (
                <p className="flex items-center gap-2 px-2 pt-2 text-xs text-text-muted">
                    <span className="min-w-0 grow">{t('panel.weekFailed')}</span>
                    <Button size="xs" className="shrink-0" onClick={retryOlderRuns}>
                        {t('panel.retry')}
                    </Button>
                </p>
            )}
            {outdated.map((endpointId) => (
                <p key={endpointId} className="px-2 pt-2 text-xs text-text-muted">
                    {t('panel.outdated', { machine: endpoints.find(({ id }) => id === endpointId)?.label ?? '' })}
                </p>
            ))}
        </>
    );
}
