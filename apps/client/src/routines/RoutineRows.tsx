import { useChats } from '@adecore/agents-react/state';
import { ContextMenu, EntryRow, Icon, SectionLabel, Spinner } from '@adecore/ui';
import type { RoutineRun } from '@ruimte/contracts';
import clsx from 'clsx';
import { CircleX, Hand } from 'lucide-react';
import { useRef, type MouseEvent, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { OtherMachine } from '@/machines/OtherMachine';
import { OutputProjectGlyph } from '@/output/look';
import { RoutineKindIcon } from '@/routines/RoutineKindIcon';
import { RoutineMenuItems } from '@/routines/RoutineMenu';
import { momentWords, type ResultRow, type RoutineRow, type RowClock, type RowSection } from '@/routines/rows';
import { useRunText } from '@/routines/run-text';
import { runWords } from '@/routines/words';
import { endpointKey } from '@/state/keys';
import { useSeenOnce } from '@/surface/useSeenOnce';

/* How far outside the list a result is read already, so scrolling meets words rather than a gap. */
const READ_AHEAD = '160px';

/* What a row does, for every list of the panel. */
export interface RowActions {
    /* A press opens the row, and closes it again. `keyboard` is one without the pointer, which takes the focus along into what opens. */
    press(row: RoutineRow, how: { expanded: boolean; keyboard: boolean }): void;
    expand(row: RoutineRow): void;
    run(row: RoutineRow): void;
    remove(row: RoutineRow): void;
}

interface RowListProps {
    clock: RowClock;
    actions: RowActions;

    /* The project of the window, null on Home. A row of another one carries its mark. */
    projectId: string | null;

    openKey: string | null;
    openRef: Ref<HTMLElement>;
}

export function RoutineSections({ sections, ...list }: RowListProps & { sections: readonly RowSection[] }) {
    return sections.map(({ id, title, urgent, rows }) => (
        <section key={id} className="flex flex-col gap-0.5" aria-label={title}>
            <RowsHeading title={title} count={rows.length} urgent={urgent} />
            {rows.map((row) => (
                <RoutineRowButton key={row.key} row={row} {...list} />
            ))}
        </section>
    ));
}

function RowsHeading({ title, count, urgent = false }: { title: string; count: number; urgent?: boolean }) {
    return (
        <SectionLabel render={<h3 />} className="flex items-center gap-2 px-2 pt-3 pb-1">
            {urgent && <span aria-hidden="true" className="size-1.5 rounded-full bg-status-needs-you" />}
            {title}
            <span className="ml-auto tabular-nums">{count}</span>
        </SectionLabel>
    );
}

/* What every row is to a pointer and the keyboard, whatever it draws. */
function rowButtonProps(row: RoutineRow, open: boolean, { press, expand }: RowActions, expanded = false) {
    return {
        'data-routine-row': row.key,
        'aria-haspopup': 'dialog' as const,
        'aria-expanded': open,
        // The second click of a double click is no press of its own, or it would close what the first one opened.
        onClick: (event: MouseEvent) => event.detail < 2 && press(row, { expanded, keyboard: event.detail === 0 }),
        onDoubleClick: () => expand(row)
    };
}

function RowMenu({ row, actions, children }: { row: RoutineRow; actions: RowActions; children: ReactNode }) {
    return (
        <ContextMenu.Root>
            {children}
            <ContextMenu.Popup>
                <RoutineMenuItems endpointId={row.endpointId} entry={row.entry} onRun={() => actions.run(row)} onRemove={() => actions.remove(row)} />
            </ContextMenu.Popup>
        </ContextMenu.Root>
    );
}

interface RoutineRowButtonProps extends RowListProps {
    row: RoutineRow;
    timeAt?: 'start' | 'end';
}

export function RoutineRowButton({ row, timeAt, clock, actions, projectId, openKey, openRef }: RoutineRowButtonProps) {
    const own = useRef<HTMLSpanElement>(null);
    const seen = useSeenOnce(own, READ_AHEAD);
    const open = row.key === openKey;

    return (
        <RowMenu row={row} actions={actions}>
            <ContextMenu.Trigger
                render={
                    <EntryRow
                        ref={open ? (openRef as Ref<HTMLButtonElement>) : undefined}
                        icon={<RowIcon row={row} />}
                        title={<RowTitle row={row} projectId={projectId} />}
                        detail={
                            row.detail === null ? undefined : (
                                <span ref={own}>
                                    <RowDetail row={row} clock={clock} seen={seen} />
                                </span>
                            )
                        }
                        time={row.time}
                        timeAt={timeAt}
                        selected={open}
                        muted={row.muted}
                        {...rowButtonProps(row, open, actions)}
                    />
                }
            />
        </RowMenu>
    );
}

function RowTitle({ row: { endpointId, entry }, projectId }: { row: RoutineRow; projectId: string | null }) {
    return (
        <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate">{entry.routine.title}</span>
            {entry.projectId !== projectId && <OutputProjectGlyph endpointId={endpointId} projectId={entry.projectId} size={12} />}
            {projectId === null && <OtherMachine endpointId={endpointId} />}
        </span>
    );
}

function RowIcon({ row: { icon, entry } }: { row: RoutineRow }) {
    switch (icon) {
        case 'needs':
            return <Icon icon={Hand} size={14} className="text-status-needs-you" />;
        case 'failed':
            return <Icon icon={CircleX} size={14} className="text-status-error" />;
        case 'running':
            return <Spinner size={14} />;
        case 'kind':
            return <RoutineKindIcon routine={entry.routine} />;
    }
}

function RowDetail({ row, clock, seen }: { row: RoutineRow; clock: RowClock; seen: boolean }) {
    const { detail, endpointId, entry } = row;

    switch (detail?.kind) {
        case undefined:
            return null;
        case 'text':
            return detail.text;
        case 'failures':
            return (
                <>
                    {detail.text}, <span className="text-status-error">{detail.failed}</span>
                </>
            );
        case 'question':
            return <WaitingFor endpointId={endpointId} run={detail.run} clock={clock} />;
        case 'result':
            return <ResultLine endpointId={endpointId} artifactId={entry.artifactId} run={detail.run} before={detail.before} clock={clock} seen={seen} />;
    }
}

interface ResultLineProps {
    endpointId: string;
    artifactId: string | undefined;
    run: RoutineRun;
    before?: string;
    clock: RowClock;
    seen: boolean;
}

/* The first words of what a run delivered, and how it ended until they are read. */
function ResultLine({ endpointId, artifactId, run, before, clock, seen }: ResultLineProps) {
    const line = useRunText(endpointId, run, artifactId, seen)?.line ?? runWords(run, clock.timeZone);

    return before === undefined ? line : `${before}. ${line}`;
}

/*
 * What a waiting run asks, from the status of its chat that every client hears, since the routine's own
 * wire carries no question. Until that status is here it says since when the run waits.
 */
function WaitingFor({ endpointId, run, clock }: { endpointId: string; run: RoutineRun; clock: RowClock }) {
    const { t } = useTranslation('routines');
    const { chatId } = run;
    const request = useChats((s) => (chatId === undefined ? undefined : s.statusByKey[endpointKey(endpointId, chatId)]?.info.requests?.[0]));
    const asked = request?.question?.questions[0]?.question ?? request?.approval?.subject;

    return asked || t('panel.waitsSince', { time: momentWords(run.at, clock) });
}

export function ResultSections({ sections, ...list }: RowListProps & { sections: readonly { id: string; title: string; rows: readonly ResultRow[] }[] }) {
    return sections.map(({ id, title, rows }) => (
        <section key={id} className="flex flex-col" aria-label={title}>
            <RowsHeading title={title} count={rows.length} />
            {rows.map((row) => (
                <ResultEntry key={row.key} row={row} {...list} />
            ))}
        </section>
    ));
}

/* One result to read, which opens as the window it is read in. */
function ResultEntry({ row, clock, actions, projectId, openKey, openRef }: RowListProps & { row: ResultRow }) {
    const { t } = useTranslation('routines');
    const own = useRef<HTMLSpanElement>(null);
    const seen = useSeenOnce(own, READ_AHEAD);
    const open = row.key === openKey;
    const { endpointId, entry, run, more } = row;
    const text = useRunText(endpointId, run, entry.artifactId, seen);

    return (
        <RowMenu row={row} actions={actions}>
            <ContextMenu.Trigger
                render={
                    <button
                        ref={open ? (openRef as Ref<HTMLButtonElement>) : undefined}
                        type="button"
                        className={clsx(
                            'flex min-w-0 flex-col gap-1 rounded-lg px-2 py-2.5 text-left',
                            open ? 'bg-surface-active' : 'hover:bg-surface-hover data-popup-open:bg-surface-hover'
                        )}
                        {...rowButtonProps(row, open, actions, true)}
                    />
                }
            >
                <span className="flex min-w-0 items-center gap-2">
                    <RoutineKindIcon routine={entry.routine} />
                    <span className="min-w-0 grow text-sm font-medium text-text">
                        <RowTitle row={row} projectId={projectId} />
                    </span>
                    {row.icon === 'needs' && <Icon icon={Hand} size={12} className="shrink-0 text-status-needs-you" />}
                    <span className="shrink-0 text-xs text-text-muted tabular-nums">{row.time}</span>
                </span>
                <span ref={own} className="min-w-0 text-xs">
                    {row.icon === 'needs' ? (
                        <span className="line-clamp-2 text-text-muted">
                            <WaitingFor endpointId={endpointId} run={run} clock={clock} />
                        </span>
                    ) : row.icon === 'failed' ? (
                        <span
                            className={clsx(
                                'line-clamp-2 rounded-md bg-surface-sunken px-2.5 py-2 break-words whitespace-pre-wrap text-status-error',
                                text?.tail != null && 'font-mono'
                            )}
                        >
                            {text?.tail ?? runWords(run, clock.timeZone)}
                        </span>
                    ) : (
                        <span className="line-clamp-2 break-words text-text-muted">{text?.line ?? runWords(run, clock.timeZone)}</span>
                    )}
                </span>
                {more > 0 && <span className="text-xs text-text-faint">{t('panel.moreRuns', { count: more })}</span>}
            </ContextMenu.Trigger>
        </RowMenu>
    );
}
