import { useChats, type ChatStatuses } from '@adecore/agents-react/state';
import { useProjectNodes } from '@/controllers/worktrees';
import { useSessions } from '@/state/sessions';
import { worktreeSessionsOf } from '@/worktree-rules/worktree-rows';

const NO_SESSIONS: ReturnType<typeof useSessions.getState>['byKey'] = {};
const NO_CHATS: ChatStatuses = {};

/* The agents a worktree dialog counts, and none while it is closed: the dialogs stay mounted for their closing animation. */
export function useWorktreeAgents(open: boolean) {
    return {
        nodes: worktreeSessionsOf(useProjectNodes(open)),
        sessions: useSessions((state) => (open ? state.byKey : NO_SESSIONS)),
        chats: useChats((state) => (open ? state.statusByKey : NO_CHATS))
    };
}
