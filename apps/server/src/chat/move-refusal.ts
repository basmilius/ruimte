import type { ChatMoveRefusal, Task } from '@ruimte/contracts';

export interface MoveRefusalDeps {
    inChats(chatId: string): boolean;
    /* A turn runs, or the chat waits on a person. A chat nobody loaded since a restart does neither. */
    working(chatId: string): boolean;
    lineage: { startedBy(chatId: string): string | null };
    agents: {
        /* The hidden agents that move along, the ones those opened included. */
        under(chatId: string): readonly string[];
        /* Whether one of them has a place of its own that cannot go along: on a canvas of Chats, or in a worktree. */
        rooted(chatId: string): boolean;
        /* A turn that runs, a question that waits, or work that is owed. */
        working(agentId: string): boolean;
    };
    tasks: { involving(chatId: string): ReadonlyArray<Pick<Task, 'status'>> };
    outbox: { ofTarget(target: string): readonly unknown[]; owed(kind: 'resume-limit', target: string): { notBefore: number } | undefined };
    notices: { waiting(chatId: string): readonly unknown[] };
}

/*
 * Why a chat cannot leave Chats now, or null. Each reason is something the write that removes the
 * view from Chats would end or orphan. A fork's lineage and agents that are done travel, so they refuse nothing.
 */
export function moveRefusal(chatId: string, deps: MoveRefusalDeps): ChatMoveRefusal | null {
    if (!deps.inChats(chatId)) {
        return { reason: 'not-in-chats' };
    }
    if (deps.working(chatId)) {
        return { reason: 'working' };
    }
    // Its start is held to the folder of the project it was opened in, so the new folder would be refused.
    if (deps.lineage.startedBy(chatId) !== null || deps.agents.rooted(chatId)) {
        return { reason: 'agents' };
    }
    const agents = deps.agents.under(chatId);
    if (agents.some((id) => deps.agents.working(id)) || [chatId, ...agents].some((id) => deps.tasks.involving(id).some((task) => task.status === 'open'))) {
        return { reason: 'tasks' };
    }
    if (deps.outbox.ofTarget(chatId).length > 0) {
        const limit = deps.outbox.owed('resume-limit', chatId);
        return limit === undefined ? { reason: 'owed' } : { reason: 'owed', at: limit.notBefore };
    }
    if (deps.notices.waiting(chatId).length > 0) {
        return { reason: 'messages' };
    }
    return null;
}
