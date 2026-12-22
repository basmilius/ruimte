import type { WindowCalls } from '@/extensions/host/project/calls';
import { callScope, inRepository } from '@/extensions/host/project/scope';

const LOG_LIMIT = 30;

export function gitCalls(): WindowCalls<'git'> {
    return {
        'git.status': async (options) => {
            const { link } = callScope();
            const status = await link.request('git.status', inRepository(link, options?.repository));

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
        'git.diff': async (path, options) => {
            const { link } = callScope();
            const { diff, added, deleted, binary, kind, ...file } = await link.request('git.diff', {
                ...inRepository(link, options?.repository),
                scope: 'worktree',
                path,
                omitNewText: true,
                ...(options?.staged === undefined ? {} : { staged: options.staged })
            });

            return { path: file.path, diff, added, deleted, binary, kind: kind ?? null };
        },
        'git.log': async (options) => {
            const { link } = callScope();
            const { commits } = await link.request('git.log', { ...inRepository(link, options?.repository), limit: options?.limit ?? LOG_LIMIT });

            // Git writes an author date in seconds; everything else an extension reads is in milliseconds.
            return commits.map(({ hash, shortHash, subject, author, at, refs }) => ({ hash, shortHash, subject, author, at: at * 1000, refs }));
        }
    };
}
