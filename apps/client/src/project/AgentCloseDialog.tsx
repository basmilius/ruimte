import { agentCloseAsk } from '@/project/agent-asks';
import { CloseProjectDialog } from '@/project/CloseProjectDialog';

/* The close confirmation an agent's `project_close` raised. */
export function AgentCloseDialog() {
    const ask = agentCloseAsk.useRequest();

    return <CloseProjectDialog closing={ask} onClose={() => agentCloseAsk.set(null)} />;
}
