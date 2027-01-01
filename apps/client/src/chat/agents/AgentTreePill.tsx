import { useChatScope, type SubagentSlotProps } from '@adecore/agents-react';
import { useChats } from '@adecore/agents-react/state';
import { ErrorBoundary, Popover, Surface } from '@adecore/ui';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEndpoints } from '@/state/endpoints';
import { useSessions } from '@/state/sessions';
import { useTasks } from '@/state/tasks';
import { useWaitingSince } from '@/state/waiting';
import { agentTree, countAgents, summaryState, everyAgent } from './agent-tree';
import { AgentStateMark } from './AgentStateMark';
import { AgentTreeRows } from './AgentTreeRows';
import { registerAgentTree } from './open-trees';
import { useStateWord } from './state-word';

/* The line over the composer that says how far the agents of a chat are, those they started included. It opens the list of them. */
export function AgentTreePill({ chatId, items }: SubagentSlotProps) {
    const { t } = useTranslation(['agent-chat', 'shell']);
    const stateWord = useStateWord();
    const { id: endpointId, keyOf } = useChatScope();
    const key = keyOf(chatId);
    const endpoints = useEndpoints((state) => state.endpoints);
    const tasks = useTasks((state) => state.byEndpoint);
    const chats = useChats((state) => state.activityByKey);
    const sessions = useSessions((state) => state.byKey);
    const waitingSince = useWaitingSince((state) => state.byKey);
    const pill = useRef<HTMLButtonElement>(null);
    // The width of the column the pill stands in, which the list never grows past; null while it is closed.
    const [column, setColumn] = useState<number | null>(null);
    // The branches a person folded or unfolded against what they do by themselves; kept while the list is closed.
    const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({});

    const agents = agentTree(chatId, items, { endpoints, tasks, chats, sessions, waitingSince }, endpointId);
    const { total, done, active, waiting } = countAgents(agents);
    const summary = summaryState(agents);

    const counts = active > 0 && total > 1;
    const label = counts
        ? [t('activity.progress', { done, total }), waiting > 0 && t('activity.needsYou', { count: waiting })].filter(Boolean).join(', ')
        : t('activity.subagents', { count: active > 0 ? active : total });

    const setOpen = (open: boolean): void => setColumn(open ? (pill.current?.parentElement?.getBoundingClientRect().width ?? 0) : null);

    useEffect(() => registerAgentTree(key, () => setColumn(pill.current?.parentElement?.getBoundingClientRect().width ?? 0)), [key]);

    return (
        <Popover.Root open={column !== null} onOpenChange={setOpen}>
            <Surface
                render={<Popover.Trigger ref={pill} aria-label={counts && waiting > 0 ? label : `${label}, ${stateWord(summary)}`} />}
                className="pointer-events-auto inline-flex h-7.5 max-w-full min-w-0 items-center gap-1.5 rounded-full px-3 text-xs text-text-muted tabular-nums hover:text-text"
            >
                <AgentStateMark state={summary} wait={everyAgent(agents).find(({ state }) => state === summary)?.wait ?? null} />
                <span className="truncate">{label}</span>
            </Surface>
            <Popover.Popup side="top" className="w-80" style={column ? { maxWidth: column } : undefined} aria-label={t('shell:agentTree.title')}>
                <ErrorBoundary label={t('shell:agentTree.failedToDraw')} resetKeys={[column === null]}>
                    <AgentTreeRows chatId={chatId} agents={agents} folds={folds} onFolds={setFolds} onClose={() => setOpen(false)} />
                </ErrorBoundary>
            </Popover.Popup>
        </Popover.Root>
    );
}
