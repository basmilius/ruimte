import { useChatScope, type SubagentSlotProps } from '@adecore/agents-react';
import { statusWordOf, summaryWordOf } from '@adecore/agents-react/chat';
import { StatusIcon } from '@adecore/agents-react/chat/ui';
import { useChats } from '@adecore/agents-react/state';
import { Icon, Surface } from '@adecore/ui';
import { taskIdOfRow } from '@ruimte/contracts';
import { MessageCircleQuestionMark } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { taskWait } from '@/state/delegation';
import { useSessions } from '@/state/sessions';
import { useTasks } from '@/state/tasks';
import { agentTreeDialog } from '@/surface/agent-tree-dialog';

/* The line over the composer that says how far the agents of a chat are. It opens every one of them, with what each cost. */
export function AgentTreePill({ chatId, items }: SubagentSlotProps) {
    const { t } = useTranslation('agent-chat');
    const { id: endpointId } = useChatScope();
    const tasks = useTasks((state) => state.byEndpoint[endpointId]);
    const chats = useChats((state) => state.activityByKey);
    const sessions = useSessions((state) => state.byKey);

    const states = items.map((item) => {
        const taskId = taskIdOfRow(item);
        const task = taskId === null ? null : (tasks?.[taskId] ?? null);
        const waits = task?.status === 'open' && taskWait(task, sessions, chats, endpointId)?.kind === 'needs-you';

        return { word: statusWordOf(item, task), waits };
    });

    const words = states.map(({ word }) => word);
    const working = words.filter((word) => word === 'running' || word === 'paused').length;
    const waiting = states.filter(({ waits }) => waits).length;

    const label =
        working > 0 && items.length > 1
            ? [
                  t('activity.progress', { done: words.filter((word) => word === 'done').length, total: items.length }),
                  waiting > 0 && t('activity.needsYou', { count: waiting })
              ]
                  .filter(Boolean)
                  .join(', ')
            : t('activity.subagents', { count: working > 0 ? working : items.length });

    return (
        <Surface
            render={<button type="button" onClick={() => agentTreeDialog.set({ endpointId, chatId })} />}
            className="pointer-events-auto inline-flex h-7.5 max-w-full min-w-0 items-center gap-1.5 rounded-full px-3 text-xs text-text-muted tabular-nums hover:text-text"
        >
            {waiting > 0 ? (
                <Icon icon={MessageCircleQuestionMark} size={14} className="shrink-0 text-status-needs-you" />
            ) : (
                <StatusIcon word={summaryWordOf(words)} />
            )}
            {label}
        </Surface>
    );
}
