import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
    extensionProjectPath,
    type GitActionPayload,
    type GitActionResult,
    type GitBlobResult,
    type GitCompareMode,
    type GitCompareResult,
    type GitDiffResult,
    type GitLogResult,
    type GitRefsResult,
    type GitStatus,
    type Worktree
} from '@ruimte/contracts';
import type { MachineHome } from '../disk/machine-home.ts';
import { refuseOutside } from '../fs/within.ts';
import { GitActions, makeBranch } from '../git/actions.ts';
import { compareBranches, readSnapshot } from '../git/compare.ts';
import { diffFile } from '../git/diff.ts';
import { readLog } from '../git/log.ts';
import { listRefs } from '../git/refs.ts';
import { toplevel, type LeftOut } from '../git/run.ts';
import { stagePaths, unstagePaths } from '../git/stage.ts';
import type { GitStatusWatcher } from '../git/status-watcher.ts';
import type { Worktrees } from '../git/worktrees.ts';
import { ExtensionRefusal } from './refusal.ts';

/* What a comparison is asked for: the two sides, how they are held against one another and how many commits of each. */
interface ComparedSides {
    from: string;
    to: string;
    mode: GitCompareMode;
    limit: number;
}

/* The repositories of a project as an extension reads and changes them. `folder` is the project's and `repository` a folder in it. */
export interface ExtensionGitPort {
    status(folder: string, repository: string): Promise<GitStatus>;
    diff(folder: string, repository: string, path: string, staged: boolean): Promise<GitDiffResult>;
    log(folder: string, repository: string, limit: number): Promise<GitLogResult>;
    refs(folder: string, repository: string): Promise<GitRefsResult>;
    /* One file as the commit `at` names holds it. */
    blob(folder: string, repository: string, path: string, at: string): Promise<GitBlobResult>;
    compare(folder: string, repository: string, sides: ComparedSides): Promise<GitCompareResult>;
    stage(folder: string, repository: string, paths: readonly string[]): Promise<void>;
    unstage(folder: string, repository: string, paths: readonly string[]): Promise<void>;
    /* What is staged, with the hooks and the signing of a commit in the Git panel. Answers the new commit. */
    commit(folder: string, repository: string, message: string, signal: AbortSignal): Promise<{ hash: string }>;
    fetch(folder: string, repository: string, signal: AbortSignal): Promise<void>;
    /* Makes the branch and leaves the checkout where it is. Answers the commit it is at. */
    createBranch(folder: string, repository: string, name: string, from: string | undefined): Promise<string>;
    /* The worktree of a branch, made when the branch has none. */
    createWorktree(
        place: { projectId: string; folder: string },
        repository: string,
        branch: string,
        base: string | undefined
    ): Promise<{ worktree: Worktree; created: boolean }>;
}

interface ProjectGitDeps {
    machineHome: Pick<MachineHome, 'refuse' | 'refuseHolding' | 'stateWithin'>;
    statuses: Pick<GitStatusWatcher, 'status'>;
    worktrees: Pick<Worktrees, 'add'>;
}

/* The reads and actions of a client's `git.*` requests, always held to the project folder, past every symlink. */
export function extensionProjectGit({ machineHome, statuses, worktrees }: ProjectGitDeps): ExtensionGitPort {
    // A checkout may hold the machine's home, so what runs over all of it leaves the machine's state out.
    const leftOut: LeftOut = (top) => machineHome.stateWithin(top);
    const actions = new GitActions(leftOut);

    const placed = async (folder: string, repository: string): Promise<string> => {
        const cwd = extensionProjectPath(folder, repository);

        if (cwd === null) {
            throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
        }

        await machineHome.refuse(cwd);
        await refuseOutside(cwd, folder);

        return cwd;
    };

    // A file is named from the root of its checkout, which may hold the machine's own state.
    const withFiles = async (folder: string, repository: string, paths: readonly string[]): Promise<string> => {
        const cwd = await placed(folder, repository);
        const top = await toplevel(cwd);

        await Promise.all(paths.map((path) => machineHome.refuseHolding(resolve(top, path))));

        return cwd;
    };

    /* An action of the Git panel, which ends with the call that asked for it. */
    const act = async (payload: Omit<GitActionPayload, 'actionId'>, signal: AbortSignal): Promise<GitActionResult> => {
        const actionId = `extension-${randomUUID()}`;
        const cancel = (): void => actions.cancel(actionId);

        if (signal.aborted) {
            throw new ExtensionRefusal('cancelled', 'The call was stopped');
        }

        signal.addEventListener('abort', cancel, { once: true });

        try {
            return await actions.run({ ...payload, actionId }, () => undefined);
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    };

    return {
        status: async (folder, repository) => statuses.status(await placed(folder, repository)),
        diff: async (folder, repository, path, staged) =>
            diffFile(await withFiles(folder, repository, [path]), path, { scope: 'worktree', staged, ignoreWhitespace: false, omitNewText: true }, null),
        log: async (folder, repository, limit) => readLog(await placed(folder, repository), limit),
        refs: async (folder, repository) => listRefs(await placed(folder, repository)),
        blob: async (folder, repository, path, at) => readSnapshot(await withFiles(folder, repository, [path]), at, path),
        compare: async (folder, repository, { from, to, mode, limit }) => compareBranches(await placed(folder, repository), from, to, mode, leftOut, limit),
        stage: async (folder, repository, paths) => stagePaths(await withFiles(folder, repository, paths), paths),
        unstage: async (folder, repository, paths) => unstagePaths(await withFiles(folder, repository, paths), paths),
        async commit(folder, repository, message, signal) {
            const { commit } = await act({ cwd: await placed(folder, repository), kind: 'commit', subject: message }, signal);

            return { hash: commit?.hash ?? '' };
        },
        async fetch(folder, repository, signal) {
            await act({ cwd: await placed(folder, repository), kind: 'fetch' }, signal);
        },
        createBranch: async (folder, repository, name, from) => makeBranch(await placed(folder, repository), name, from),
        async createWorktree({ projectId, folder }, repository, branch, base) {
            const { worktree, created } = await worktrees.add(
                await placed(folder, repository),
                branch,
                { madeBy: 'client', projectId },
                base === undefined ? {} : { base }
            );

            return { worktree, created };
        }
    };
}
