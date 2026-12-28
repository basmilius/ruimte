import { lazyDialog } from '@adecore/ui';
import { useAttentionQueue } from '@/attention/queue';
import type { DialogContribution } from '@/registry/dialogs';
import { agentTreeDialog } from '@/surface/agent-tree-dialog';

const AttentionQueue = lazyDialog(
    () => import('@/overview/AttentionQueue'),
    'AttentionQueue',
    useAttentionQueue,
    (state) => state.projectKey !== null
);

const AgentTree = lazyDialog(
    () => import('@/overview/AgentTree'),
    'AgentTree',
    agentTreeDialog.store,
    (state) => state.request !== null
);

export const ATTENTION_DIALOGS: readonly DialogContribution[] = [
    { id: 'attention-queue', surface: 'dialog', component: AttentionQueue },
    { id: 'agent-tree', surface: 'dialog', component: AgentTree }
];
