import { folderOf, type ProjectCallHandlers } from './call.ts';

const LOG_LIMIT = 30;

export const gitCalls: ProjectCallHandlers<'git'> = {
    'git.status': async (context, options) => {
        const status = await context.machine.git().status(folderOf(context), options?.repository ?? '.');

        return {
            repository: status.repo,
            root: status.root,
            branch: status.branch,
            upstream: status.upstream,
            ahead: status.ahead,
            behind: status.behind,
            files: status.files.map(({ path, state, status: letter, added, deleted, binary }) => ({ path, state, status: letter, added, deleted, binary })),
            truncated: status.truncated
        };
    },
    'git.diff': async (context, path, options) => {
        const { diff, added, deleted, binary, kind, ...file } = await context.machine
            .git()
            .diff(folderOf(context), options?.repository ?? '.', path, options?.staged === true);

        return { path: file.path, diff, added, deleted, binary, kind: kind ?? null };
    },
    'git.log': async (context, options) => {
        const { commits } = await context.machine.git().log(folderOf(context), options?.repository ?? '.', options?.limit ?? LOG_LIMIT);

        // Git writes an author date in seconds; everything else an extension reads is in milliseconds.
        return commits.map(({ hash, shortHash, subject, author, at, refs }) => ({ hash, shortHash, subject, author, at: at * 1000, refs }));
    }
};
