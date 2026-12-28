import { createDialogState } from '@/registry/dialog-state';

/* Text a search found that has no place of its own in the window: the result of an agent whose chat is gone, or the plan of a hidden agent. */
export type FoundText = { kind: 'result'; endpointId: string; taskId: string } | { kind: 'plan'; endpointId: string; chatId: string; planId: string };

export const foundTextDialog = createDialogState<FoundText>();
