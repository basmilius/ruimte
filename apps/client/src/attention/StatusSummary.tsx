import { useChats } from '@adecore/agents-react/state';
import { Button, Icon, IconButton, Separator, Tooltip } from '@adecore/ui';
import { CircleCheck, CircleX, ListChecks } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { openAttentionQueue } from '@/attention/queue';
import { WaitLabel } from '@/attention/WaitLabel';
import { revealNode } from '@/project/views';
import { groupAttention, isUnseen, useAttention } from '@/state/attention';
import { useCanvasStore } from '@/state/canvas';
import { useEndpointId } from '@/state/current-endpoint';
import { shownChatOfNode } from '@/state/design-chat';
import { endpointOfNode } from '@/state/keys';
import { useSessions } from '@/state/sessions';
import { useSnoozes } from '@/state/snooze';
import { useTasks } from '@/state/tasks';
import { useProjectNodes, type ProjectNodeRef } from '@/state/view-nodes';
import { waitAskLine } from '@/state/wait-ask';
import { oldestWaitingFirst, useWaitingSince, waitDetailsOf } from '@/state/waiting';
import { StatusDot } from '@/surface/StatusDot';
import { useCardWaits } from './card-waits';

function Walker({ label, detail, count, ids, children }: { label: string; detail?: ReactNode; count: number; ids: string[]; children: ReactNode }) {
    const canvasStore = useCanvasStore();
    const next = (): void => {
        // Starts after the selected node, so repeated clicks visit every node in the list. A design is
        // selected as its node and counted as the chat it shows.
        const { selection, nodes } = canvasStore.getState();
        const selected = selection.map((id) => (nodes[id] === undefined ? id : (shownChatOfNode(nodes[id]) ?? id)));
        const at = ids.findIndex((id) => selected.includes(id));
        const target = ids[(at + 1) % ids.length];
        if (target) {
            revealNode(target);
        }
    };
    return (
        <Tooltip
            label={
                <>
                    {label}
                    {detail}
                </>
            }
        >
            <Button className="tabular-nums" aria-label={label} onClick={next}>
                {children}
                {count}
            </Button>
        </Tooltip>
    );
}

const WAITING_LINES = 3;

/* What the nodes that wait ask, the one that waited longest first. */
function WaitingLines({ nodes, ids }: { nodes: readonly ProjectNodeRef[]; ids: readonly string[] }) {
    const { t } = useTranslation('shell');
    const endpointId = useEndpointId();
    const sessions = useSessions((s) => s.byKey);
    const chats = useChats((s) => s.activityByKey);
    const since = useWaitingSince((state) => state.byKey);
    const cardWaits = useCardWaits();
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const lines = ids.slice(0, WAITING_LINES).flatMap((id) => {
        const node = byId.get(id);
        if (!node) {
            return [];
        }

        const detail = waitDetailsOf(node, sessions, chats, since, endpointId, cardWaits);
        const ask = detail.ask;

        return [{ id, detail, line: t('status.waitingLine', { title: node.title, ask: ask ? waitAskLine(ask) : t('notifications.needsYou') }) }];
    });
    const rest = ids.length - lines.length;

    return (
        <>
            {lines.map(({ id, detail, line }) => (
                <span key={id} className="flex items-center gap-2 text-text-muted">
                    <span className="min-w-0 truncate">{line}</span>
                    <WaitLabel detail={detail} />
                </span>
            ))}
            {rest > 0 && <span className="block text-text-muted">{t('status.moreWaiting', { count: rest })}</span>}
        </>
    );
}

/*
 * What the project still wants from a person: how many nodes are waiting on you, how many agents are
 * working, and how many failed or finished while you were not looking. Every one of them is counted in
 * `state/attention.ts`. The badge on the app's icon goes by the same rules over every open project (`shell-activity.ts`).
 */
export function StatusSummary() {
    const { t } = useTranslation('shell');
    const endpointId = useEndpointId();
    const sessions = useSessions((s) => s.byKey);
    const chats = useChats((s) => s.activityByKey);
    const unseen = useAttention((s) => s.unseen);
    const snoozes = useSnoozes((s) => s.byKey);
    const tasks = useTasks((s) => s.byEndpoint);
    const since = useWaitingSince((state) => state.byKey);
    const cardWaits = useCardWaits();
    const nodes = useProjectNodes();

    const groups = groupAttention(nodes, sessions, chats, endpointId, unseen, snoozes, tasks);
    const waiting = new Set(groups.needsYou);
    const waitingIds = oldestWaitingFirst(
        nodes.filter((node) => waiting.has(node.id)),
        sessions,
        chats,
        since,
        endpointId,
        cardWaits
    ).map((node) => node.id);
    // The queue keeps a failed turn until the next one; the dock counts it until somebody looked, as it does a finished one.
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const failed = groups.failed.filter((id) => isUnseen(unseen, endpointOfNode(byId.get(id) ?? {}, endpointId), id));

    if ([groups.needsYou, groups.failed, groups.paused, groups.working, groups.finished].every((ids) => ids.length === 0)) {
        return null;
    }

    return (
        <>
            <div className="flex items-center gap-1">
                <IconButton icon={ListChecks} label={t('attention.openQueue')} onClick={openAttentionQueue} />
                {groups.needsYou.length > 0 && (
                    <Walker
                        label={t('status.nextNeedsYou')}
                        detail={<WaitingLines nodes={nodes} ids={waitingIds} />}
                        count={groups.needsYou.length}
                        ids={waitingIds}
                    >
                        <StatusDot status="needs-you" plain />
                    </Walker>
                )}
                {failed.length > 0 && (
                    <Walker label={t('status.nextFailed')} count={failed.length} ids={failed}>
                        <Icon icon={CircleX} size={12} className="text-status-error" />
                    </Walker>
                )}
                {groups.working.length > 0 && (
                    <Tooltip label={t('status.working')}>
                        <span
                            role="status"
                            aria-label={t('status.workingCount', { count: groups.working.length })}
                            className="flex h-8 items-center gap-1.5 px-3 text-xs font-medium tabular-nums text-text-muted"
                        >
                            <StatusDot status="running" plain />
                            {groups.working.length}
                        </span>
                    </Tooltip>
                )}
                {groups.finished.length > 0 && (
                    <Walker label={t('status.nextFinished')} count={groups.finished.length} ids={groups.finished}>
                        <Icon icon={CircleCheck} size={12} className="text-status-idle" />
                    </Walker>
                )}
            </div>
            <Separator />
        </>
    );
}
