import { statusLookOf } from '@adecore/agents-react/chat';
import { Icon, Spinner } from '@adecore/ui';
import clsx from 'clsx';
import { Hand, MessageCircleQuestion } from 'lucide-react';
import type { WaitDetails } from '@/state/waiting';
import type { TreeAgentState } from './agent-tree';

/* How an agent stands, in one mark. The words beside it say it to a screen reader. */
export function AgentStateMark({ state, wait, className }: { state: TreeAgentState; wait: WaitDetails | null; className?: string }) {
    if (state === 'running' || state === 'delegating') {
        return <Spinner size={14} className={clsx('shrink-0', state === 'running' ? 'text-status-running' : 'text-text-faint', className)} />;
    }

    if (state === 'waiting') {
        return <Icon icon={wait?.kind === 'question' ? MessageCircleQuestion : Hand} size={14} className={clsx('shrink-0 text-status-needs-you', className)} />;
    }

    const look = statusLookOf(state);

    return <Icon icon={look.icon} size={14} className={clsx('shrink-0', look.tone, className)} />;
}
