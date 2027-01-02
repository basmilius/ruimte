import type { ActionActor } from '@ruimte/actions';
import { callerPlace } from '../agent-calls/worktree.ts';
import type { WorktreePlace } from '../git/worktree-place.ts';
import type { ServerActionContext } from './context.ts';

/*
 * The worktree the asking agent works in, in the project the action runs in. An agent that reached this project from
 * another one has its worktree over there, and a person or Voice has none.
 */
export async function ownWorktree({ host, origin, place }: ServerActionContext, actor: ActionActor): Promise<WorktreePlace | null> {
    return actor.kind === 'agent' && origin === undefined ? callerPlace(host, actor.id, place) : null;
}
