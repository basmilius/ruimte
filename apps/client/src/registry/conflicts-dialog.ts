import { createDialogState } from '@/registry/dialog-state';

interface ConflictRequest {
    cwd: string;
    path?: string;
}

/* The checkout whose conflicts are open in the overlay; null while it is closed. Here since a merge, the changes panel and an extension all open it. */
export const conflictsDialog = createDialogState<ConflictRequest>();
