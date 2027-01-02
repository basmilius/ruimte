import { createDialogState } from '@/registry/dialog-state';

/* The id of the hidden agent whose conversation is open over the window. It stands in no view, so this is where a person reads it and writes to it. */
export const agentChatDialog = createDialogState<string>();
