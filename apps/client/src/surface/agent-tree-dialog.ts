import { createDialogState } from '@/registry/dialog-state';

/* The chat whose agents and their cost are open over the window, on the machine it runs on. */
export const agentTreeDialog = createDialogState<{ endpointId: string; chatId: string }>();
