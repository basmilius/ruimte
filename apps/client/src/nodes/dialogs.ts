import { lazyDialog } from '@adecore/ui';
import type { DialogContribution } from '@/registry/dialogs';
import { agentChatDialog } from '@/surface/agent-chat-dialog';

const AgentChatDialog = lazyDialog(
    () => import('@/nodes/AgentChatDialog'),
    'AgentChatDialog',
    agentChatDialog.store,
    (state) => state.request !== null
);

export const NODE_DIALOGS: readonly DialogContribution[] = [{ id: 'agent-chat', surface: 'dialog', component: AgentChatDialog }];
