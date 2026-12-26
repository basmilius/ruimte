import type { AgentKind } from '@ruimte/contracts';
import { createNodeAction, createViewAction } from '@/action-port/person-actions';
import { hasActiveCanvas, useDocument } from '@/state/document';

interface WorktreeChat {
    cwd: string;
    provider: AgentKind;
    /* The account of that CLI; absent leaves it to the project and the order of the accounts. */
    account?: string;
}

/*
 * A chat in a worktree: a node on the canvas on screen, and in any other view a chat view of its own,
 * since a worktree chat is asked for from wherever the project's folder is. Resolves the chat's id.
 */
export async function createWorktreeChat(session: WorktreeChat): Promise<string | null> {
    if (hasActiveCanvas(useDocument.getState())) {
        return createNodeAction('chat', session);
    }

    // A standalone view keeps its session under its own id.
    return createViewAction('chat', session);
}
