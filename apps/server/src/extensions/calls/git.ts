import type { GitBlobResult, GitCommit, GitDiffFile } from '@ruimte/contracts';
import type * as Project from '../../../../../packages/extension/project';
import { ExtensionRefusal } from '../refusal.ts';
import { folderOf, type ProjectCallHandlers } from './call.ts';

const COMMITS_LIMIT = 30;

/* Git writes an author date in seconds; everything else an extension reads is in milliseconds. */
function commitOf({ hash, shortHash, subject, author, at, refs }: GitCommit): Project.GitCommit {
    return { hash, shortHash, subject, author, at: at * 1000, refs };
}

function fileDiffOf({ path, diff, added, deleted, binary, kind }: GitDiffFile): Project.GitFileDiff {
    return { path, diff, added, deleted, binary, kind: kind ?? null };
}

/* Why a commit has no text to answer for a path, in the codes `files.readText` gives for the same. */
function noBlob(path: string, commit: string, omitted: GitBlobResult['omitted']): ExtensionRefusal {
    if (omitted === 'missing') {
        return new ExtensionRefusal('not-found', `${path} is not in ${commit}`);
    }

    if (omitted === 'too-large') {
        return new ExtensionRefusal('limit', `${path} is more text than one read of a commit carries`);
    }

    return new ExtensionRefusal('refused', `${path} is not a text file in ${commit}`);
}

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
        return fileDiffOf(await context.machine.git().diff(folderOf(context), options?.repository ?? '.', path, options?.staged === true));
    },
    'git.log': async (context, options) => {
        const { commits } = await context.machine.git().log(folderOf(context), options?.repository ?? '.', options?.limit ?? COMMITS_LIMIT);

        return commits.map(commitOf);
    },
    'git.refs': async (context, options) => {
        const { refs } = await context.machine.git().refs(folderOf(context), options?.repository ?? '.');

        return refs.map(({ name, kind, current, isDefault, commit, at, worktree }) => ({
            name,
            kind,
            current,
            default: isDefault,
            commit: commit ?? null,
            at: at * 1000,
            // The main checkout is a worktree to git too, so the branch it is on names one.
            inWorktree: worktree !== undefined && !current
        }));
    },
    'git.blob': async (context, path, options) => {
        const { commit, text, omitted, symlink } = await context.machine.git().blob(folderOf(context), options?.repository ?? '.', path, options?.at ?? 'HEAD');

        if (text === undefined) {
            throw noBlob(path, commit, omitted);
        }

        return { commit, path, text, symlink: symlink === true };
    },
    'git.compare': async (context, from, to, options) => {
        const { fromCommit, toCommit, baseCommit, diff, left, right } = await context.machine.git().compare(folderOf(context), options?.repository ?? '.', {
            from,
            to,
            mode: options?.tips === true ? 'tips' : 'merge-base',
            limit: options?.limit ?? COMMITS_LIMIT
        });

        return {
            from: fromCommit,
            to: toCommit,
            base: baseCommit,
            files: (diff.files ?? []).map(fileDiffOf),
            truncated: diff.truncated === true,
            onlyInFrom: { commits: left.commits.map(commitOf), truncated: left.next !== null },
            onlyInTo: { commits: right.commits.map(commitOf), truncated: right.next !== null }
        };
    },
    'git.stage': (context, paths, options) => context.machine.git().stage(folderOf(context), options?.repository ?? '.', paths),
    'git.unstage': (context, paths, options) => context.machine.git().unstage(folderOf(context), options?.repository ?? '.', paths),
    'git.commit': (context, message, options) => context.machine.git().commit(folderOf(context), options?.repository ?? '.', message, context.signal),
    'git.createBranch': async (context, name, options) => ({
        commit: await context.machine.git().createBranch(folderOf(context), options?.repository ?? '.', name, options?.from)
    }),
    'git.fetch': (context, options) => context.machine.git().fetch(folderOf(context), options?.repository ?? '.', context.signal)
};
