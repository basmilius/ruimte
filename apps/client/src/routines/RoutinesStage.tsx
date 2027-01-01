import { Button, ButtonGroup, Dialog, EmptyState, ErrorBoundary, Icon, IconButton, Menu, Segmented, Select, Separator, useNow } from '@adecore/ui';
import { formatDateTime } from '@adecore/ui/format';
import type { RoutineEntry } from '@ruimte/contracts';
import i18next from 'i18next';
import { ChevronLeft, ChevronRight, CircleAlert, Clock, Info, MoreHorizontal, Play, Plus, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { NOON_MS, weekOf, type AgendaWeek } from '@/routines/agenda';
import { openRoutineForm } from '@/routines/form-state';
import { lastOpenedProject, takesRoutines } from '@/routines/new-routine';
import { runRoutineAndShow } from '@/routines/routine-commands';
import { useRoutineList, type MachineRoutines } from '@/routines/routine-list';
import { AgendaLegend, RoutineAgenda, RoutineWeekList, type AgendaGroup } from '@/routines/RoutineAgenda';
import { RoutineDetail } from '@/routines/RoutineDetail';
import { RoutineMachineScope } from '@/routines/RoutineMachineScope';
import { RemoveRoutineDialog, RoutineMenuItems } from '@/routines/RoutineMenu';
import { RoutineSide } from '@/routines/RoutineSide';
import { useEndpointId } from '@/state/current-endpoint';
import { useEndpointLabel, useEndpoints } from '@/state/endpoints';
import { endpointKey } from '@/state/keys';
import { isThisMachine } from '@/state/local-machine';
import { useProject } from '@/state/project';
import { useProjectList } from '@/state/project-list';
import { leaveRoutines, setRoutinesFilter, setRoutinesLayout, showRoutine, stepWeek, useRoutinesStage, type RoutineRef } from '@/state/routines-stage';
import { failed } from '@/surface/surface-failure';
import { useConnections } from '@/transport/status';
import { RoutinesScene } from '@/ui/EmptyScenes';

const MINUTE_MS = 60_000;

/* The routines of the open project's machine, on the clock of that machine. */
export function RoutinesStage() {
    const open = useRoutinesStage((s) => s.open);
    const endpointId = useEndpointId();
    const list = useRoutineList(endpointId);
    const result = list?.status === 'ready' ? list.result : null;

    return (
        <RoutinesSheet
            open={open && list !== null}
            status={list?.status ?? 'loading'}
            machines={result === null ? [] : [{ endpointId, result }]}
            timeZone={result?.timeZone ?? 'UTC'}
        />
    );
}

interface StageBodyProps {
    status: 'loading' | 'ready' | 'failed';
    machines: readonly MachineRoutines[];

    /* The one every time is written in, except that of a schedule. */
    timeZone: string;

    /* Over the week, what is missing from it. */
    notice?: ReactNode;
}

export function RoutinesSheet({ open, ...body }: StageBodyProps & { open: boolean }) {
    const { t } = useTranslation('routines');

    return (
        <Dialog.Root open={open} onOpenChange={(next) => !next && leaveRoutines()}>
            <Dialog.Popup aria-label={t('stage.title')} className="flex h-[calc(100dvh-80px)] w-[calc(100vw-112px)] flex-col overflow-hidden">
                <ErrorBoundary label={failed('routines')} className="grow">
                    <StageBody {...body} />
                </ErrorBoundary>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

function StageBody({ status, machines, timeZone, notice }: StageBodyProps) {
    const { t } = useTranslation('routines');
    const projectId = useProject((s) => s.current?.projectId ?? null);
    const projectName = useProject((s) => s.current?.name ?? '');
    const stage = useRoutinesStage();

    if (status !== 'ready') {
        return (
            <>
                <StageHeader />
                {notice}
                <div className="grid grow place-items-center">
                    {status === 'loading' ? (
                        <EmptyState busy>{t('stage.loading')}</EmptyState>
                    ) : (
                        <EmptyState icon={CircleAlert}>{t('stage.failed')}</EmptyState>
                    )}
                </div>
            </>
        );
    }
    const shown = stage.routine === null ? null : routineIn(machines, stage.routine);
    if (shown !== null) {
        const { endpointId, entry, rev } = shown;

        return (
            <RoutineMachineScope endpointId={endpointId}>
                <DetailHeader endpointId={endpointId} entry={entry} rev={rev} />
                <RoutineDetail endpointId={endpointId} entry={entry} rev={rev} runId={stage.runId} timeZone={timeZone} />
            </RoutineMachineScope>
        );
    }
    return <WeekStage machines={machines} timeZone={timeZone} notice={notice} projectId={projectId} projectName={projectName} />;
}

/* The routine the stage was asked for, on the machine it named, or on the first that has it. */
function routineIn(
    machines: readonly MachineRoutines[],
    { endpointId: asked, projectId, routineId }: RoutineRef
): { endpointId: string; entry: RoutineEntry; rev: number } | null {
    for (const { endpointId, result } of machines) {
        const entry = result.routines.find((candidate) => candidate.projectId === projectId && candidate.routine.id === routineId);

        if (entry !== undefined && (asked === undefined || asked === endpointId)) {
            return { endpointId, entry, rev: result.revs[projectId] ?? 0 };
        }
    }

    return null;
}

function StageHeader({ crumbs, children }: { crumbs?: ReactNode; children?: ReactNode }) {
    const { t } = useTranslation('routines');
    return (
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-2 text-sm">
            <Icon icon={Clock} size={14} className="ml-1 text-text-muted" />
            {crumbs ?? <h2 className="font-medium text-text">{t('stage.title')}</h2>}
            {children}
            <Separator />
            <Button size="sm" onClick={leaveRoutines}>
                <Icon icon={X} size={14} />
                {t('stage.close')}
            </Button>
        </header>
    );
}

interface WeekStageProps extends Omit<StageBodyProps, 'status'> {
    projectId: string | null;
    projectName: string;
}

/* The week of the open project or of every project. On Home there is no open one, so it is always every project. */
function WeekStage({ machines, timeZone, notice, projectId, projectName }: WeekStageProps) {
    const { t } = useTranslation('routines');
    const offset = useRoutinesStage((s) => s.week);
    const filter = useRoutinesStage((s) => s.filter);
    const layout = useRoutinesStage((s) => s.layout);
    const now = useNow(MINUTE_MS);
    const week = weekOf(now, timeZone, offset);
    const grouped = projectId === null || filter === 'all';
    const projects = useProjectList((s) => s.projects);
    const endpoints = useEndpoints((s) => s.endpoints);
    const connections = useConnections();
    const windowEndpointId = useEndpointId();
    const last = lastOpenedProject(
        projects,
        endpoints,
        machines.map(({ endpointId }) => endpointId).filter((endpointId) => takesRoutines(connections[endpointId]))
    );
    const start = last === null ? null : { endpointId: last.endpointId, projectId: last.summary.projectId, pickProject: true, pickMachine: true };
    const newIn = projectId === null ? start : { projectId, pickProject: grouped };
    const all = groupsOf(machines, projectId, projectName);
    const groups = grouped ? all : all.filter((group) => group.projectId === projectId);
    const machine = useEndpointLabel(windowEndpointId) ?? '';
    // As the project switcher does: only another machine is named.
    const filterLabel = (which: string): string => (isThisMachine(windowEndpointId) ? which : t('filter.on', { projects: which, machine }));
    const agenda = { groups, week, now, timeZone, showMachine: projectId === null };

    return (
        <>
            <StageHeader>
                <Separator />
                <span className="truncate font-medium text-text">{rangeWords(week, timeZone)}</span>
                <span className="shrink-0 text-xs text-text-faint">{t('stage.week', { number: week.number })}</span>
                <IconButton icon={Info} size="sm" label={t('side.legend')} tooltip={<AgendaLegend />} />
                <span className="grow" />
                <ButtonGroup>
                    <IconButton icon={ChevronLeft} size="sm" label={t('stage.previousWeek')} onClick={() => stepWeek(-1)} />
                    <IconButton icon={ChevronRight} size="sm" label={t('stage.nextWeek')} onClick={() => stepWeek(1)} />
                </ButtonGroup>
                <Button size="sm" disabled={offset === 0} onClick={() => stepWeek(0)}>
                    {t('stage.today')}
                </Button>
                <Separator />
                <Segmented
                    label={t('layout.label')}
                    size="sm"
                    value={layout}
                    onValueChange={setRoutinesLayout}
                    options={[
                        { id: 'week', label: t('layout.week') },
                        { id: 'list', label: t('layout.list') }
                    ]}
                />
                {projectId !== null && (
                    <Select
                        size="sm"
                        label={t('filter.label')}
                        value={filter}
                        onValueChange={setRoutinesFilter}
                        items={[
                            { value: 'project', label: filterLabel(t('filter.thisProject')) },
                            { value: 'all', label: filterLabel(t('filter.all')) }
                        ]}
                    />
                )}
                {newIn !== null && (
                    <Button size="sm" variant="primary" onClick={() => openRoutineForm(newIn)}>
                        <Icon icon={Plus} size={14} />
                        {t('actions.new')}
                    </Button>
                )}
            </StageHeader>
            {notice}
            <div className="flex min-h-0 grow">
                {layout === 'list' ? (
                    <RoutineWeekList {...agenda} />
                ) : groups.length === 0 && projectId !== null && !grouped ? (
                    <div className="relative flex min-w-0 grow flex-col">
                        <RoutineAgenda {...agenda} empty />
                        {/* Over the empty week, which shows through. */}
                        <div className="pointer-events-none absolute inset-x-0 top-14 bottom-0 grid place-items-center bg-surface/50 p-6">
                            <EmptyState
                                scene={<RoutinesScene />}
                                title={t('stage.emptyTitle')}
                                action={
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        className="pointer-events-auto"
                                        onClick={() => openRoutineForm({ projectId, pickProject: grouped })}
                                    >
                                        <Icon icon={Plus} size={14} />
                                        {t('actions.new')}
                                    </Button>
                                }
                            >
                                {t('stage.empty')}
                            </EmptyState>
                        </div>
                    </div>
                ) : (
                    <RoutineAgenda {...agenda} />
                )}
                {/* Every project's, whatever the filter: the clock's dot counts them all, so this is where it is explained. */}
                <RoutineSide machines={machines} projectId={grouped ? null : projectId} timeZone={timeZone} showMachine={projectId === null} />
            </div>
        </>
    );
}

/* `20 to 26 October`: the month once when both ends share it, the year only when the week crosses into another. */
function rangeWords(week: AgendaWeek, timeZone: string): string {
    const from = week.days[0]!.start + NOON_MS;
    const to = week.days[6]!.start + NOON_MS;
    const part = (at: number, options: Intl.DateTimeFormatOptions): string => formatDateTime(at, { ...options, timeZone });
    const sameYear = part(from, { year: 'numeric' }) === part(to, { year: 'numeric' });
    const fromDay = part(from, { day: 'numeric', month: 'long' });
    const toDay = part(to, sameYear ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' });
    if (part(from, { month: 'numeric' }) !== part(to, { month: 'numeric' })) {
        return i18next.t('routines:stage.range', { from: fromDay, to: toDay });
    }
    // The shared month is written once, on the side the region writes it: `20 to 26 October`, `October 20 to 26`.
    const dayFirst = toDay.startsWith(part(to, { day: 'numeric' }));
    return i18next.t('routines:stage.range', {
        from: dayFirst ? part(from, { day: 'numeric' }) : fromDay,
        to: dayFirst ? toDay : part(to, { day: 'numeric' })
    });
}

/* The open project first, then the others by name, each with its routines in the order the machine keeps them. */
function groupsOf(machines: readonly MachineRoutines[], projectId: string | null, projectName: string): AgendaGroup[] {
    const groups = new Map<string, AgendaGroup>();

    for (const { endpointId, result } of machines) {
        for (const entry of result.routines) {
            const key = endpointKey(endpointId, entry.projectId);
            const group = groups.get(key) ?? {
                endpointId,
                projectId: entry.projectId,
                projectName: entry.projectId === projectId ? projectName : entry.projectName,
                entries: [],
                rev: result.revs[entry.projectId] ?? 0,
                timeZone: result.timeZone
            };
            group.entries.push(entry);
            groups.set(key, group);
        }
    }

    return [...groups.values()].sort(
        (left, right) => Number(right.projectId === projectId) - Number(left.projectId === projectId) || left.projectName.localeCompare(right.projectName)
    );
}

function DetailHeader({ endpointId, entry, rev }: { endpointId: string; entry: RoutineEntry; rev: number }) {
    const { t } = useTranslation('routines');
    const [removing, setRemoving] = useState(false);

    return (
        <StageHeader
            crumbs={
                <nav className="flex min-w-0 items-center gap-1.5" aria-label={t('stage.breadcrumb')}>
                    <button type="button" className="shrink-0 text-text-muted hover:text-text" onClick={() => showRoutine(null)}>
                        {t('stage.title')}
                    </button>
                    <span className="text-text-faint">/</span>
                    <h2 className="truncate font-medium text-text">{entry.routine.title}</h2>
                </nav>
            }
        >
            <span className="grow" />
            <Button size="sm" variant="primary" disabled={!entry.approved} onClick={() => void runRoutineAndShow(endpointId, entry)}>
                <Icon icon={Play} size={14} />
                {t('actions.runNow')}
            </Button>
            <Menu.Root>
                <IconButton icon={MoreHorizontal} size="sm" label={t('actions.more')} render={<Menu.Trigger />} />
                <Menu.Popup align="end">
                    <RoutineMenuItems endpointId={endpointId} entry={entry} run={false} onRemove={() => setRemoving(true)} />
                </Menu.Popup>
            </Menu.Root>
            <RemoveRoutineDialog
                endpointId={endpointId}
                entry={entry}
                rev={rev}
                open={removing}
                onClose={() => setRemoving(false)}
                onRemoved={() => showRoutine(null)}
            />
        </StageHeader>
    );
}
