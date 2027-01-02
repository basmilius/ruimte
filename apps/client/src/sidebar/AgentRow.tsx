import { AgentIcon } from '@adecore/agents-react/providers';
import { Icon, Pill, Tooltip } from '@adecore/ui';
import type { AgentKind, AgentStatus, CanvasNodeKind } from '@ruimte/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BackgroundMark } from '@/attention/BackgroundMark';
import { EndMark } from '@/attention/StopMark';
import { ChildWaitLabel, ElapsedTime, WaitLabel } from '@/attention/WaitLabel';
import { WorkingMark } from '@/attention/WorkingMark';
import { ProcessAlertIcon } from '@/processes/ProcessAlertMark';
import type { AgentWork } from '@/state/agent-work';
import { NODE_KIND_ICONS } from '@/surface/canvas/node-icons';
import { Favicon } from '@/surface/Favicon';
import type { SidebarNode } from '@/surface/sidebar-rows';
import { SnoozedMark } from '@/surface/Snooze';
import { StatusDot } from '@/surface/StatusDot';
import { showsTaskMark } from '@/tasks/task-mark';
import { TaskMark } from '@/tasks/TaskMark';

/* Every row opens with the same 16px square, so a view and a node under it line up one indent apart. */
export const ICON_SLOT = 'grid size-4 shrink-0 place-items-center';

/*
 * What a row wears at its left edge: a page its own favicon, an agent the mark of its CLI, and
 * anything else the glyph of its kind. The 16px slot is the same either way, so nothing shifts.
 */
export function RowIcon({ id, kind, provider, className }: { id: string; kind: CanvasNodeKind; provider: AgentKind | null; className?: string }) {
    if (kind === 'browser') {
        return <Favicon id={id} />;
    }
    if (provider && (kind === 'chat' || kind === 'terminal')) {
        return <AgentIcon kind={provider} size={14} className={className} />;
    }
    return <Icon icon={NODE_KIND_ICONS[kind]} size={14} className={className} />;
}

export function UnsentDraftMark() {
    const { t } = useTranslation('shell');
    return (
        <Tooltip label={t('sidebar.unsentDraft')}>
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-text-faint" />
        </Tooltip>
    );
}

/* A row at rest carries no dot. A green one on every idle chat read as news that never went away,
   while a turn that ended unseen has its own mark. */
function RowStatus({
    status,
    work,
    chatId,
    endpointId
}: {
    status: AgentStatus | null;
    work: AgentWork | null | undefined;
    chatId?: string;
    endpointId?: string;
}) {
    if (status === 'running' || status === 'idle') {
        if (work === 'background') {
            return <BackgroundMark chatId={chatId} endpointId={endpointId} />;
        }
        // What a held agent waits on stands beside this, in `ChildWaitLabel`.
        return work && work !== 'held' ? <WorkingMark plain delegating={work === 'delegating'} chatId={chatId} endpointId={endpointId} /> : null;
    }
    return status && <StatusDot status={status} plain />;
}

/* When a row came to stand as it does, as far as its machine says; a turn that goes on has no such moment. */
function standsSince({ stop, silentSince, finished, status, activity }: Marked): number | null {
    if (stop?.state === 'failed') {
        return stop.at;
    }
    if (stop) {
        return null;
    }
    return silentSince ?? (finished || status === 'error' ? (activity ?? null) : null);
}

type Marked = Pick<SidebarNode, 'status' | 'work' | 'draft' | 'alerts' | 'childWait'> & Partial<SidebarNode>;

/*
 * What an agent's row says at its right edge, the same in every list: the sidebar, "Needs you", another
 * project and the attention queue. `timed` also dates what is no wait, for a list a person reads to the end.
 * The row points `aria-describedby` at `alertsId` while its node has warnings (`describedByAlerts`).
 */
export function AgentMarks({
    node,
    endpointId,
    alertsId,
    timed = false,
    children
}: {
    node: Marked;
    endpointId: string;
    alertsId: string;
    timed?: boolean;
    children?: ReactNode;
}) {
    const needsYou = node.status === 'needs-you';
    const since = timed && !needsYou ? standsSince(node) : null;
    return (
        <>
            {node.draft && <UnsentDraftMark />}
            {node.task && showsTaskMark(node.task, node.work, node.finished === true) && <TaskMark task={node.task} />}
            {since !== null && <ElapsedTime since={since} />}
            <EndMark status={node.status} stop={node.stop} finished={node.finished === true && !node.childWait} />
            {node.alerts && <ProcessAlertIcon alerts={node.alerts} descriptionId={alertsId} />}
            {children}
            {node.snoozedUntil && <SnoozedMark until={node.snoozedUntil} />}
            {node.childWait && !needsYou && <ChildWaitLabel wait={node.childWait} />}
            {needsYou && node.wait ? (
                <WaitLabel detail={node.wait} snoozed={Boolean(node.snoozedUntil)} />
            ) : (
                <RowStatus
                    status={node.status}
                    work={node.work}
                    chatId={node.kind === 'chat' || node.kind === 'design' ? node.id : undefined}
                    endpointId={node.endpointId ?? endpointId}
                />
            )}
        </>
    );
}

/*
 * The title of an agent and where it stands: its view in the sidebar, its project in the attention queue. Without
 * `tagged` a routine run keeps the room of its tag for its name, where the icon of the row says what it is.
 */
export function AgentTitle({ node, title = node.title, place, tagged = true }: { node: SidebarNode; title?: string; place: string | null; tagged?: boolean }) {
    const { t } = useTranslation('shell');
    return (
        <>
            <span className="min-w-0 truncate">{title || t(`nodeKinds.${node.kind}`)}</span>
            {node.run &&
                (tagged ? (
                    <Pill size="sm" tone="muted" className="shrink-0">
                        {t('sidebar.routineRun')}
                    </Pill>
                ) : (
                    <span className="sr-only"> {t('sidebar.routineRun')}</span>
                ))}
            {place && <span className="min-w-0 shrink truncate text-xs text-text-faint">{place}</span>}
            <span className="grow" />
        </>
    );
}
