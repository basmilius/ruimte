import { folderOf, type ProjectCallHandlers } from './call.ts';

/* `worktrees.list` and `worktrees.diff` are the machine's own actions; making one is an action only a client runs. */
export const worktreesCalls: ProjectCallHandlers<'worktrees'> = {
    'worktrees.create': async (context, branch, options) => {
        const { worktree, created } = await context.machine
            .git()
            .createWorktree({ projectId: context.projectId, folder: folderOf(context) }, options?.repository ?? '.', branch, options?.base);

        return { branch: worktree.branch, absolutePath: worktree.path, created };
    }
};
