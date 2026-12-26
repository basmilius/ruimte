import type { ProjectToClose } from '@/project/CloseProjectDialog';
import { createDialogState } from '@/registry/dialog-state';

/* The confirmation an agent's `project_close` raised, with what the machine said closing would end. */
interface AgentCloseAsk extends ProjectToClose {
    agent: string;
}

export const agentCloseAsk = createDialogState<AgentCloseAsk>();

/* The folder an agent's `project_open` asked to make a project; only the person's own open of it makes one. */
interface AgentFolderAsk {
    endpointId: string;
    folder: string;
    agent: string;
}

export const agentFolderAsk = createDialogState<AgentFolderAsk>();
