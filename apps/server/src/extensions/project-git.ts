import { randomUUID } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import { extensionProjectPath, type GitActionPayload, type GitActionResult, type GitBlobResult, type GitDiffFile, type Worktree } from '@ruimte/contracts';
import type * as Project from '../../../../packages/extension/project';
import type { MachineHome } from '../disk/machine-home.ts';
import { realOfNearest, realOrNull, realOrSelf } from '../disk/real-path.ts';
import { refuseOutside } from '../fs/within.ts';
import { GitActions, makeBranch } from '../git/actions.ts';
import { pinSides, readSnapshot } from '../git/compare.ts';
import { diffCommits, diffFile } from '../git/diff.ts';
import { readHistory, type History, type HistoryCommit } from '../git/log.ts';
import { listTags, readRefs } from '../git/refs.ts';
import { repositoryFolder } from '../git/repos.ts';
import { readGit, repositoryRoot, rootAsAsked, toplevel, type LeftOut } from '../git/run.ts';
import { literal, stagePaths, unstagePaths } from '../git/stage.ts';
import type { GitStatusWatcher } from '../git/status-watcher.ts';
import type { Worktrees } from '../git/worktrees.ts';
import { CLOSED_TO_GIT_CALLS, gitContentsRefusal, gitPathRefusal, heldDiff } from './file-rules.ts';
import { ExtensionRefusal, refuse } from './refusal.ts';

const COMMITS_LIMIT = 30;
const TAGS_LIMIT = 200;

/*
 * The repositories of a project as an extension reads and changes them. `folder` is the project's and `repository` a folder
 * in it. Every path in and out counts from the project folder, whatever repository it is of.
 */
export interface ExtensionGitPort {
    status(folder: string, repository: string): Promise<Project.GitStatus>;
    repositories(folder: string): Promise<Project.GitRepositories>;
    diff(folder: string, repository: string, path: string, staged: boolean): Promise<Project.GitFileDiff>;
    /* Judges a file as `diff` does without reading it, for a client about to show its diff: the checkout and the file in it. */
    checkDiff(folder: string, repository: string, path: string, staged: boolean): Promise<{ root: string; path: string; conflicted: boolean }>;
    log(folder: string, repository: string, options: { limit?: number; path?: string }): Promise<Project.GitLog>;
    refs(folder: string, repository: string): Promise<Project.GitRefs>;
    tags(folder: string, repository: string): Promise<Project.GitTags>;
    /* One file as the commit `at` names holds it. */
    blob(folder: string, repository: string, path: string, at: string): Promise<Project.GitBlob>;
    compare(
        folder: string,
        repository: string,
        from: string,
        to: string,
        options: { tips?: boolean; limit?: number; path?: string }
    ): Promise<Project.GitComparison>;
    stage(folder: string, repository: string, paths: readonly string[]): Promise<void>;
    unstage(folder: string, repository: string, paths: readonly string[]): Promise<void>;
    /* What is staged, or only `paths` as they are on disk, with the hooks and the signing of a commit in the Git panel. */
    commit(folder: string, repository: string, message: string, paths: readonly string[] | undefined, signal: AbortSignal): Promise<{ hash: string }>;
    fetch(folder: string, repository: string, signal: AbortSignal): Promise<void>;
    /* Makes the branch and leaves the checkout where it is. Answers the commit it is at. */
    createBranch(folder: string, repository: string, name: string, from: string | undefined): Promise<string>;
    /* The worktree of a branch, made when the branch has none, with the repository it is of as `repositories` names it. */
    createWorktree(
        place: { projectId: string; folder: string },
        repository: string,
        branch: string,
        base: string | undefined
    ): Promise<{ worktree: Worktree; repository: string; created: boolean }>;
}

interface ProjectGitDeps {
    machineHome: Pick<MachineHome, 'refuse' | 'refuseHolding' | 'stateWithin'>;
    statuses: Pick<GitStatusWatcher, 'status'>;
    worktrees: Pick<Worktrees, 'add' | 'repoList'>;
}

/* A repository of the project and how the paths of the two translate. */
interface Placed {
    cwd: string;
    top: string;
    /* A path git named from the root of the repository, from the project folder. */
    toProject(path: string): string;
    /* A path of the project as git names it. One of another repository is refused. */
    toRepository(path: string): string;
}

/* `path` from `folder` with `/` between names, `.` for the folder itself. */
export function pathFrom(folder: string, path: string): string {
    return relative(folder, path).split(sep).join('/') || '.';
}

/* Git writes a date in seconds;everything else an extension reads is in milliseconds. */
function commitOf({ at, ...commit }: HistoryCommit): Project.GitCommit {
    return { ...commit, at: at * 1000 };
}

function logOf({ commits, truncated }: History): Project.GitLog {
    return { commits: commits.map(commitOf), truncated };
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

/* Where a path leads past every link of the folders above it, with a link at its end left as it is. */
async function realOfLink(path: string): Promise<string> {
    const stats = await lstat(path).catch(() => null);

    return stats?.isSymbolicLink() === true ? join(await realOfNearest(dirname(path)), basename(path)) : realOfNearest(path);
}

/*
 * Refuses a file of the working tree git does not keep: one it ignores, one in a repository inside this one, one that is
 * not there. Git itself compares any path that is not in the index with nothing, which hands out all of it.
 */
async function assertKept(top: string, file: string, path: string): Promise<void> {
    const listed = async (...how: string[]): Promise<string[]> => (await readGit(['ls-files', '-z', ...how, '--', ...literal([file])], top))?.split('\0') ?? [];

    if ((await listed()).some(Boolean) || (await listed('--others', '--exclude-standard')).includes(file)) {
        return;
    }

    throw (await realOrNull(resolve(top, file))) === null
        ? new ExtensionRefusal('not-found', `${path} is not there`)
        : new ExtensionRefusal('refused', `${path} is no file git keeps in this repository`);
}

/* The reads and actions of a client's `git.*` requests, always held to the project folder, past every symlink. */
export function extensionProjectGit({ machineHome, statuses, worktrees }: ProjectGitDeps): ExtensionGitPort {
    // A checkout may hold the machine's home, so what runs over all of it leaves the machine's state out.
    const leftOut: LeftOut = (top) => machineHome.stateWithin(top);
    const actions = new GitActions(leftOut);

    const inside = async (folder: string, repository: string): Promise<string> => {
        const cwd = extensionProjectPath(folder, repository);

        if (cwd === null) {
            throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
        }

        refuse(gitPathRefusal(pathFrom(folder, cwd)));
        await machineHome.refuse(cwd);
        await refuseOutside(cwd, folder);

        return cwd;
    };

    const translated = async (folder: string, cwd: string, top: string): Promise<Placed> => {
        // Git names its root with every symlink resolved, so the project folder is held against it the same way.
        const base = await realOrSelf(folder);

        return {
            cwd,
            top,
            toProject: (path) => pathFrom(base, resolve(top, path)),
            toRepository(path) {
                const given = extensionProjectPath(folder, path);
                // An absolute one spells the project folder as a person opened it, which may be through a symlink.
                const full = resolve(base, given === null ? path : relative(folder, given));

                if (!isWithin(top, full)) {
                    throw new ExtensionRefusal('refused', `${path} is not in the repository of ${pathFrom(folder, cwd)}`);
                }

                return pathFrom(top, full);
            }
        };
    };

    const placed = async (folder: string, repository: string): Promise<Placed> => {
        const cwd = await inside(folder, repository);

        return translated(folder, cwd, await toplevel(cwd));
    };

    /* The same for a call on files, each named as git names it. A checkout may hold the machine's own state. */
    const withFiles = async (folder: string, repository: string, paths: readonly string[]): Promise<Placed & { files: string[] }> => {
        const place = await placed(folder, repository);
        const files = paths.map(place.toRepository);

        await Promise.all(
            files.map(async (path) => {
                refuse(gitPathRefusal(place.toProject(path)));
                await machineHome.refuseHolding(resolve(place.top, path));
            })
        );

        return { ...place, files };
    };

    /*
     * The same for a call that hands out the contents of the files or puts them in the index, which stay within what `files`
     * reaches: by their name, and by where the folders above them really lead. A link itself is only its target's name to git.
     */
    const withContents = async (folder: string, repository: string, paths: readonly string[]): Promise<Placed & { files: string[] }> => {
        const place = await withFiles(folder, repository, paths);

        await Promise.all(
            place.files.map(async (path) => {
                refuse(gitContentsRefusal(place.toProject(path)));
                refuse(gitContentsRefusal(place.toProject(await realOfLink(resolve(place.top, path)))));
            })
        );

        return place;
    };

    /* The one file or folder a read is narrowed to; none for the whole repository. */
    const narrowed = async (folder: string, repository: string, path: string | undefined): Promise<Placed & { under: string | undefined }> => {
        if (path === undefined) {
            return { ...(await placed(folder, repository)), under: undefined };
        }

        const { files, ...place } = await withFiles(folder, repository, [path]);

        return { ...place, under: files[0] === '.' ? undefined : files[0] };
    };

    /* An action of the Git panel, which ends with the call that asked for it. */
    const act = async (payload: Omit<GitActionPayload, 'actionId'>, signal: AbortSignal, only?: readonly string[]): Promise<GitActionResult> => {
        const actionId = `extension-${randomUUID()}`;
        const cancel = (): void => actions.cancel(actionId);

        if (signal.aborted) {
            throw new ExtensionRefusal('cancelled', 'The call was stopped');
        }

        signal.addEventListener('abort', cancel, { once: true });

        try {
            return await actions.run({ ...payload, actionId }, () => undefined, only);
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    };

    const fileDiffOf = ({ path, diff, added, deleted, binary, kind }: GitDiffFile, { toProject }: Placed): Project.GitFileDiff => ({
        path: toProject(path),
        diff,
        added,
        deleted,
        binary,
        kind: kind ?? null
    });

    /* One file whose change an extension may read. */
    const forDiff = async (folder: string, repository: string, path: string, staged: boolean): Promise<Placed & { file: string }> => {
        const { files, ...place } = await withContents(folder, repository, [path]);
        const [file] = files as [string];

        if (!staged) {
            await assertKept(place.top, file, path);
        }

        return { ...place, file };
    };

    return {
        async status(folder, repository) {
            const cwd = await inside(folder, repository);
            const status = await statuses.status(cwd, { sized: true });
            const top = status.repo ? await repositoryRoot(cwd) : null;
            const place = top === null ? null : await translated(folder, cwd, top);
            // `git.changed` follows the repository the project folder is in, and no other one of the project.
            const followed = top !== null && top === (await repositoryRoot(folder));

            return {
                repository: status.repo,
                root: place?.toProject('.') ?? null,
                branch: status.branch,
                upstream: status.upstream,
                ahead: status.ahead,
                behind: status.behind,
                files: status.files.map(({ path, state, status: letter, added, deleted, binary }) => ({
                    path: place?.toProject(path) ?? path,
                    state,
                    status: letter,
                    added,
                    deleted,
                    binary
                })),
                truncated: status.truncated,
                live: status.live && followed
            };
        },
        async repositories(folder) {
            const { repos, truncated } = await worktrees.repoList(folder);
            const found = await Promise.all(
                repos.map(async (repo): Promise<Project.GitRepository[]> => {
                    const at = await repositoryFolder(folder, repo.path);

                    // A person added this one for their agents; an extension's project ends at its folder.
                    if (repo.outside === true || extensionProjectPath(folder, at) === null) {
                        return [];
                    }

                    const { cwd, toProject } = await placed(folder, at);

                    return [{ folder: at, name: repo.name ?? repo.label, root: toProject('.'), branch: (await statuses.status(cwd)).branch }];
                })
            );

            return { repositories: found.flat(), truncated };
        },
        async diff(folder, repository, path, staged) {
            const { file, ...place } = await forDiff(folder, repository, path, staged);
            const { files: _files, ...diff } = await diffFile(
                place.cwd,
                file,
                {
                    scope: 'worktree',
                    staged,
                    ignoreWhitespace: false,
                    omitNewText: true,
                    except: CLOSED_TO_GIT_CALLS,
                    mayShow: (oldPath) => gitContentsRefusal(place.toProject(oldPath)) === null
                },
                null
            );

            return fileDiffOf(diff, place);
        },
        async checkDiff(folder, repository, path, staged) {
            const { cwd, top, file } = await forDiff(folder, repository, path, staged);

            if ((await lstat(resolve(top, file)).catch(() => null))?.isDirectory() === true) {
                throw new ExtensionRefusal('refused', `${path} is a folder`);
            }

            const unmerged = await readGit(['ls-files', '--unmerged', '--', ...literal([file])], top);

            return { root: await rootAsAsked(cwd, top), path: file, conflicted: unmerged !== null && unmerged !== '' };
        },
        async log(folder, repository, { limit = COMMITS_LIMIT, path }) {
            const { top, under } = await narrowed(folder, repository, path);

            return logOf(await readHistory(top, 'HEAD', limit, under));
        },
        async refs(folder, repository) {
            const { refs, truncated } = await readRefs(await inside(folder, repository));

            return {
                refs: refs.map(({ name, kind, current, isDefault, commit, at, worktree }) => ({
                    name,
                    kind,
                    current,
                    default: isDefault,
                    commit: commit ?? null,
                    at: at * 1000,
                    // The main checkout is a worktree to git too, so the branch it is on names one.
                    inWorktree: worktree !== undefined && !current
                })),
                truncated
            };
        },
        async tags(folder, repository) {
            const { top } = await placed(folder, repository);
            const { tags, truncated } = await listTags(top, TAGS_LIMIT);

            return { tags: tags.map(({ at, ...tag }) => ({ ...tag, at: at * 1000 })), truncated };
        },
        async blob(folder, repository, path, at) {
            const { cwd, files, toProject } = await withContents(folder, repository, [path]);
            const { commit, text, omitted, symlink } = await readSnapshot(cwd, at, files[0]!);

            if (text === undefined) {
                throw noBlob(path, commit, omitted);
            }

            return { commit, path: toProject(files[0]!), text, symlink: symlink === true };
        },
        async compare(folder, repository, from, to, { tips = false, limit = COMMITS_LIMIT, path }) {
            const place = await narrowed(folder, repository, path);
            const { fromCommit, toCommit, baseCommit } = await pinSides(place.top, from, to, tips ? 'tips' : 'merge-base');
            const [diff, onlyInFrom, onlyInTo] = await Promise.all([
                diffCommits(place.top, baseCommit, toCommit, leftOut, place.under),
                readHistory(place.top, `${toCommit}..${fromCommit}`, limit, place.under),
                readHistory(place.top, `${fromCommit}..${toCommit}`, limit, place.under)
            ]);

            return {
                from: fromCommit,
                to: toCommit,
                base: baseCommit,
                files: (diff.files ?? []).map((file) => heldDiff(fileDiffOf(file, place))),
                truncated: diff.truncated === true,
                onlyInFrom: logOf(onlyInFrom),
                onlyInTo: logOf(onlyInTo)
            };
        },
        async stage(folder, repository, paths) {
            const { cwd, files } = await withContents(folder, repository, paths);

            await stagePaths(cwd, files, CLOSED_TO_GIT_CALLS);
        },
        async unstage(folder, repository, paths) {
            const { cwd, files, toProject } = await withContents(folder, repository, paths);

            await unstagePaths(cwd, files, CLOSED_TO_GIT_CALLS, (oldPath) => gitContentsRefusal(toProject(oldPath)) === null);
        },
        async commit(folder, repository, message, paths, signal) {
            const { cwd, files } = await withContents(folder, repository, paths ?? []);
            const only = paths === undefined ? undefined : [...literal(files), ...CLOSED_TO_GIT_CALLS];
            const { commit } = await act({ cwd, kind: 'commit', subject: message }, signal, only);

            return { hash: commit?.hash ?? '' };
        },
        async fetch(folder, repository, signal) {
            await act({ cwd: await inside(folder, repository), kind: 'fetch' }, signal);
        },
        createBranch: async (folder, repository, name, from) => makeBranch(await inside(folder, repository), name, from),
        async createWorktree({ projectId, folder }, repository, branch, base) {
            const { cwd, top } = await placed(folder, repository);
            const { worktree, created } = await worktrees.add(cwd, branch, { madeBy: 'client', projectId }, base === undefined ? {} : { base });

            return { worktree, repository: await repositoryFolder(folder, top), created };
        }
    };
}
