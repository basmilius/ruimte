import { useChats } from '@adecore/agents-react/state';
import { ScrollArea, SectionLabel } from '@adecore/ui';
import type { RoutineEntry, RoutineRun } from '@ruimte/contracts';
import clsx from 'clsx';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { OtherMachine } from '@/machines/OtherMachine';
import { OutputProjectGlyph } from '@/output/look';
import { awaitingApproval, runsWaiting } from '@/routines/agenda';
import { useRoutineApproval } from '@/routines/routine-approval';
import type { MachineRoutines } from '@/routines/routine-list';
import { useRoutineWhat } from '@/routines/routine-what';
import { ApprovalActions } from '@/routines/RoutineDetail';
import { RoutineMachineScope } from '@/routines/RoutineMachineScope';
import { useScheduleWords } from '@/routines/schedule-words';
import { runWords, weekdayClock } from '@/routines/words';
import { endpointKey } from '@/state/keys';
import { unseenFailures, useRoutineFailures } from '@/state/routine-failures';
import { showRoutine } from '@/state/routines-stage';
import { HeldProgram } from '@/surface/HeldCommand';
import { HeldText } from '@/surface/HeldText';

interface RoutineSideProps {
    machines: readonly MachineRoutines[];
    projectId: string | null;
    timeZone: string;

    /* Marks what is on another machine than this one. */
    showMachine: boolean;
}

/*
 * The right column of the week, only while something waits on one of its machines, in any project: routines for
 * approval, runs waiting on a person and failed runs nobody looked at. One of another project than `projectId` carries its badge.
 */
export function RoutineSide({ machines, projectId, timeZone, showMachine }: RoutineSideProps) {
    const { t } = useTranslation('routines');
    const seen = useRoutineFailures((state) => state.seen);
    const held = machines.flatMap(({ endpointId, result }) => awaitingApproval(result.routines).map((entry) => ({ endpointId, entry })));
    const waiting = newestFirst(machines, ({ result }) => runsWaiting(result.routines));
    const failed = newestFirst(machines, ({ endpointId, result }) => unseenFailures(result.routines, seen[endpointId]));
    if (held.length === 0 && waiting.length === 0 && failed.length === 0) {
        return null;
    }
    return (
        <ScrollArea render={<aside />} className="w-[248px] shrink-0 border-l border-border" viewportClassName="flex flex-col" aria-label={t('side.label')}>
            {held.length > 0 && (
                <section className="flex flex-col gap-2 border-b border-border p-3" aria-label={t('side.approvals')}>
                    <SideHeading label={t('side.approvals')} count={held.length} />
                    {held.map(({ endpointId, entry }) => (
                        <RoutineMachineScope key={`${endpointKey(endpointId, entry.projectId)}:${entry.routine.id}`} endpointId={endpointId}>
                            <ApprovalCard
                                endpointId={endpointId}
                                entry={entry}
                                grouped={entry.projectId !== projectId}
                                showMachine={showMachine}
                                timeZone={timeZone}
                            />
                        </RoutineMachineScope>
                    ))}
                </section>
            )}
            {waiting.length > 0 && (
                <section className="flex flex-col gap-2 border-b border-border p-3" aria-label={t('side.needsYou')}>
                    <SideHeading label={t('side.needsYou')} count={waiting.length} />
                    {waiting.map(({ endpointId, entry, run }) => (
                        <SideRun
                            key={endpointKey(endpointId, run.runId)}
                            endpointId={endpointId}
                            entry={entry}
                            run={run}
                            grouped={entry.projectId !== projectId}
                            showMachine={showMachine}
                        >
                            <WaitingFor endpointId={endpointId} chatId={run.chatId} since={weekdayClock(run.at, timeZone)} />
                        </SideRun>
                    ))}
                </section>
            )}
            {failed.length > 0 && (
                <section className="flex flex-col gap-2 border-b border-border p-3" aria-label={t('side.failed')}>
                    <SideHeading label={t('side.failed')} count={failed.length} failed />
                    {failed.map(({ endpointId, entry, run }) => (
                        <SideRun
                            key={endpointKey(endpointId, run.runId)}
                            endpointId={endpointId}
                            entry={entry}
                            run={run}
                            grouped={entry.projectId !== projectId}
                            showMachine={showMachine}
                        >
                            <span className="line-clamp-2 text-xs break-words text-text-muted">{runWords(run, timeZone)}</span>
                        </SideRun>
                    ))}
                </section>
            )}
        </ScrollArea>
    );
}

/* The runs of several machines as one list. */
function newestFirst(
    machines: readonly MachineRoutines[],
    runsOf: (machine: MachineRoutines) => { entry: RoutineEntry; run: RoutineRun }[]
): { endpointId: string; entry: RoutineEntry; run: RoutineRun }[] {
    return machines
        .flatMap((machine) => runsOf(machine).map((row) => ({ ...row, endpointId: machine.endpointId })))
        .sort((left, right) => right.run.at - left.run.at);
}

/* One run of the column: its routine, what `children` says of it, and a click away in its page. */
function SideRun({
    endpointId,
    entry,
    run,
    grouped,
    showMachine,
    children
}: {
    endpointId: string;
    entry: RoutineEntry;
    run: RoutineRun;
    grouped: boolean;
    showMachine: boolean;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            className="flex items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-surface-hover"
            onClick={() => showRoutine({ endpointId, projectId: entry.projectId, routineId: entry.routine.id }, run.runId)}
        >
            {grouped && <OutputProjectGlyph endpointId={endpointId} projectId={entry.projectId} />}
            <span className="flex min-w-0 grow flex-col">
                <span className="truncate text-sm text-text">{entry.routine.title}</span>
                {children}
            </span>
            {showMachine && <OtherMachine endpointId={endpointId} />}
        </button>
    );
}

function SideHeading({ label, count, failed = false }: { label: string; count: number; failed?: boolean }) {
    return (
        <SectionLabel render={<h3 />} className="flex items-center gap-2">
            <span aria-hidden="true" className={clsx('size-1.5 rounded-full', failed ? 'bg-status-error' : 'bg-status-needs-you')} />
            {label}
            <span className="ml-auto tabular-nums">{count}</span>
        </SectionLabel>
    );
}

/*
 * What a waiting run asks, from the status of its chat that every client hears, since the routine's own
 * wire carries no question. Until that status is here it says since when the run waits.
 */
function WaitingFor({ endpointId, chatId, since }: { endpointId: string; chatId: string | undefined; since: string }) {
    const { t } = useTranslation('routines');
    const request = useChats((s) => (chatId === undefined ? undefined : s.statusByKey[endpointKey(endpointId, chatId)]?.info.requests?.[0]));
    const asked = request?.question?.questions[0]?.question ?? request?.approval?.subject;
    return <span className="line-clamp-2 text-xs break-words text-text-muted">{asked || t('side.waitsSince', { time: since })}</span>;
}

interface ApprovalCardProps {
    endpointId: string;
    entry: RoutineEntry;
    grouped: boolean;
    showMachine: boolean;
    timeZone: string;
}

function ApprovalCard({ endpointId, entry, grouped, showMachine, timeZone }: ApprovalCardProps) {
    const what = useRoutineWhat(entry);
    const approval = useRoutineApproval(endpointId, entry);
    const schedule = useScheduleWords(endpointId, entry.routine.schedule, timeZone);
    return (
        <article className="flex flex-col gap-1 rounded-lg border border-border bg-surface-raised bg-clip-padding p-3" aria-label={entry.routine.title}>
            <span className="flex min-w-0 items-center gap-2">
                {grouped && <OutputProjectGlyph endpointId={endpointId} projectId={entry.projectId} />}
                <span className="grow truncate text-sm font-medium text-text">{entry.routine.title}</span>
                {showMachine && <OtherMachine endpointId={endpointId} />}
            </span>
            <span className="text-xs text-text-faint">{schedule}</span>
            <span className="text-xs text-text-muted">{approval.origin}</span>
            {entry.routine.kind !== 'command' && <span className="text-xs break-words text-text-muted">{what}</span>}
            {entry.routine.kind === 'agent' && (
                <p className="text-xs break-words whitespace-pre-wrap text-text">
                    <HeldText text={entry.routine.prompt} />
                </p>
            )}
            {entry.routine.kind === 'command' && (
                <div className="text-xs">
                    <HeldProgram command={entry.routine.command} cwd={entry.routine.cwd ?? '.'} />
                </div>
            )}
            <ApprovalActions endpointId={endpointId} entry={entry} approval={approval} className="mt-1" />
        </article>
    );
}
