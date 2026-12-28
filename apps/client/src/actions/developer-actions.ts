import { messageOf } from '@adecore/ui';
import {
    ACTION_DEFINITIONS,
    ActionRefusal,
    sameActor,
    worktreeDiffOutput,
    type ActionActor,
    type ActionCall,
    type ActionHandler,
    type ActionHandlers,
    type ActionInput,
    type ActionName,
    type ActionOutput
} from '@ruimte/actions';
import {
    type GitActionKind,
    type GitActionPayload,
    type GitActionResult,
    type GitRepo,
    type GitRepoKind,
    type GitStatus,
    type ReadRequestMap,
    type RequestType,
    type Worktree,
    hydrateGitDiff,
    isAbsolutePath,
    isPathBelow,
    relativeTo
} from '@ruimte/contracts';
import type { StoreApi } from 'zustand';
import { GIT_OPERATION } from '@/action-port/perform';
import { connectedTo, refusing, type Requester } from '@/actions/refusal';
import { listed, plural } from '@/actions/words';
import { visibleRepos } from '@/controllers/git-repos';
import { basenameOf } from '@/paths/file-path';
import type { DocumentState } from '@/state/document';
import { useGit } from '@/state/git';
import { useProject } from '@/state/project';
import { nodesOfView } from '@/state/view-nodes';
import { orNull } from '@/transport-api/transport';
import { windowWorkspace } from '@/workspace/window';
import { commitTargets, followsOwnBranch, nextActionId } from '@/worktree-rules/git-actions';
import { nodesInWorktree, worktreeBase, worktreeSessionsOf } from '@/worktree-rules/worktree-rows';
import { defaultSubject } from '@/worktrees/worktree-merge';

/* What the git actions reach outside the document; a test hands in a fake of each. */
export interface DeveloperMachine {
    transport(): Requester | null;
    folder(): string | null;
    projectId(): string | null;
    /* The repositories a person hid from the panel, by label; "every repository" leaves them out too. */
    hiddenRepos(): readonly string[];
    runId(): string;
}

const LIVE_MACHINE: DeveloperMachine = {
    transport: () => windowWorkspace()?.connection.transport ?? null,
    folder: () => useProject.getState().current?.folder ?? null,
    projectId: () => useProject.getState().current?.projectId ?? null,
    hiddenRepos: () => useGit.getState().hiddenRepos,
    runId: nextActionId
};

interface Checkout {
    path: string;
    label: string;
}

/* A git run while it goes. One over several repositories is several requests, so a cancel is kept here for the ones still to come. */
interface Run {
    actor: ActionActor;
    canceled: boolean;
    /* Whether `git.cancel` can end it. */
    stoppable: boolean;
}

type GitRun = ActionOutput<'git.publishBranch'>;
type GitRuns = ActionOutput<'git.push'>;
type Call = ActionCall<void> & { confirmed: boolean };
/* An action's input with the id of its git run filled in, for the actions that take one. */
type TrackedInput<Name extends ActionName> = 'run' extends keyof ActionInput<Name> ? Omit<ActionInput<Name>, 'run'> & { run: string } : ActionInput<Name>;
type TrackedHandler<Name extends ActionName> = (input: TrackedInput<Name>, call: Call) => ReturnType<ActionHandler<void, Name>>;

/* A person's own dialogs already asked; everyone else answers the action's question first. */
export function asksFirst(call: Call): boolean {
    return !call.confirmed && call.actor.kind !== 'person';
}

/* What the panel calls a checkout: its path under the project folder, or its own name when it sits elsewhere. */
function labelOf(folder: string, path: string): string {
    return isPathBelow(folder, path) ? relativeTo(folder, path) : basenameOf(path);
}

function quoted(items: readonly string[]): string {
    return items.length === 0 ? 'none' : listed(items.map((item) => `“${item}”`));
}

function runOutput(checkout: Checkout, result: GitActionResult): GitRun {
    return {
        repository: checkout.label,
        path: checkout.path,
        summary: result.summary,
        output: result.output,
        commit: result.commit ?? null,
        conflicts: result.conflicts ?? []
    };
}

function branchOf(status: GitStatus): string {
    return status.branch ?? 'a detached HEAD';
}

function remoteOf(status: GitStatus): string {
    if (status.upstream === null) {
        return `the remote as a new upstream for ${branchOf(status)}`;
    }

    return followsOwnBranch(status) ? status.upstream : 'the remote';
}

/* Every path once: git lists a file that is staged and changed again since in both groups. */
function changedFiles(status: GitStatus, staged: boolean): string[] {
    return [...new Set(status.files.filter((file) => (staged ? file.state === 'staged' : true)).map((file) => file.path))];
}

function filesLine(paths: readonly string[]): string {
    const shown = paths.slice(0, 8);
    const more = paths.length - shown.length;
    return more > 0 ? `${shown.join(', ')} and ${plural(more, 'more file')}` : listed(shown);
}

/*
 * The git panel, the branch menu, the commit box, the conflict view and the worktree dialogs as
 * actions. A person's own dialogs are the confirmation, so a person runs straight through; Voice is
 * asked first for anything that throws work away, writes history or reaches a remote.
 */
export function developerActions(document: StoreApi<DocumentState>, overrides: Partial<DeveloperMachine> = {}): ActionHandlers<void> {
    const machine: DeveloperMachine = { ...LIVE_MACHINE, ...overrides };
    const running = new Map<string, Run>();

    const projectFolder = (): string => {
        const folder = machine.folder();
        if (folder === null) {
            throw new ActionRefusal('no-folder', 'This project has no folder, so it has no repository.');
        }
        return folder;
    };

    const ask = async <Type extends RequestType>(type: Type, payload: ReadRequestMap[Type]['payload']): Promise<ReadRequestMap[Type]['result']> =>
        refusing(connectedTo(machine.transport()).request(type, payload));

    const allRepos = async (): Promise<GitRepo[]> => (await ask('git.repos', { folder: projectFolder() })).repos;

    const shownRepos = async (): Promise<Checkout[]> => visibleRepos(await allRepos(), machine.hiddenRepos());

    const worktreesOf = async (inspect: boolean): Promise<Worktree[]> =>
        (await ask('git.worktree-list', { repo: projectFolder(), ...(inspect ? { inspect: true } : {}) })).worktrees;

    const worktreeNamed = async (branch: string, inspect: boolean): Promise<Worktree> => {
        const worktrees = await worktreesOf(inspect);
        const worktree = worktrees.find((candidate) => candidate.branch === branch);
        if (!worktree) {
            throw new ActionRefusal(
                'unknown-worktree',
                `${branch} is not the branch of a worktree of this project. The worktrees are ${quoted(worktrees.map((entry) => entry.branch))}.`
            );
        }
        return worktree;
    };

    /*
     * The checkout a caller means. A person's panel names one by the path it read from the machine
     * itself; anyone else's words are looked up among the repositories and worktrees of the project.
     */
    const checkoutOf = async (repository: string, call: Call): Promise<Checkout> => {
        const folder = projectFolder();
        if (call.actor.kind === 'person' && isAbsolutePath(repository)) {
            return { path: repository, label: labelOf(folder, repository) };
        }
        let listFailure: unknown = null;
        const [repos, worktrees] = await Promise.all([
            allRepos(),
            worktreesOf(false).catch((error: unknown) => {
                // A folder that only holds repositories has no worktrees of its own; any other failure matters once nothing else matched.
                listFailure = error instanceof ActionRefusal && error.code === 'not-a-repo' ? null : error;
                return [];
            })
        ]);
        const repo = repos.find((candidate) => candidate.label === repository || candidate.path === repository);
        if (repo) {
            return { path: repo.path, label: repo.label };
        }
        const worktree = worktrees.find((candidate) => !candidate.missing && (candidate.path === repository || candidate.branch === repository));
        if (worktree) {
            return { path: worktree.path, label: worktree.branch };
        }
        if (repository === folder || isPathBelow(folder, repository)) {
            return { path: repository, label: labelOf(folder, repository) };
        }
        if (listFailure !== null) {
            throw listFailure;
        }
        throw new ActionRefusal(
            'unknown-repository',
            `No repository or worktree of this project is called “${repository}”. The repositories are ${quoted(repos.map((entry) => entry.label))}.`
        );
    };

    /* One checkout, or every one the panel shows for null. */
    const checkoutsOf = async (repository: string | null | undefined, call: Call): Promise<Checkout[]> =>
        repository == null ? await shownRepos() : [await checkoutOf(repository, call)];

    const statusOf = (checkout: Checkout): Promise<GitStatus> => ask('git.status', { cwd: checkout.path });

    const statusesOf = (checkouts: readonly Checkout[]): Promise<{ checkout: Checkout; status: GitStatus }[]> =>
        Promise.all(checkouts.map(async (checkout) => ({ checkout, status: await statusOf(checkout) })));

    /* The id a request goes out under, refused once a cancel came in: the machine forgets one for a request it has not got yet. */
    const actionIdOf = (run: string): string => {
        if (running.get(run)?.canceled) {
            throw new ActionRefusal('canceled', 'The action was canceled before git started here.');
        }
        return run;
    };

    const runKind = async (checkout: Checkout, kind: GitActionKind, extra: Omit<GitActionPayload, 'cwd' | 'actionId' | 'kind'>, run: string): Promise<GitRun> =>
        runOutput(checkout, await ask('git.action', { cwd: checkout.path, actionId: actionIdOf(run), kind, ...extra }));

    /*
     * One checkout after another, never two at once. Named on its own, a refusal is the action's; over
     * every repository one that fails does not stop the rest, and each says how it went.
     */
    const runEach = async (
        checkouts: readonly Checkout[],
        single: boolean,
        kind: GitActionKind,
        extraOf: (checkout: Checkout) => Omit<GitActionPayload, 'cwd' | 'actionId' | 'kind'>,
        run: string
    ): Promise<GitRuns> => {
        if (checkouts.length === 0) {
            throw new ActionRefusal('nothing-to-do', 'No repository of this project has anything for this.');
        }
        const runs: GitRuns['runs'] = [];
        for (const checkout of checkouts) {
            try {
                runs.push({ ...(await runKind(checkout, kind, extraOf(checkout), run)), error: null });
            } catch (error: unknown) {
                if (single) {
                    throw error;
                }
                const message = messageOf(error, 'The action failed.');
                const code = error instanceof ActionRefusal ? error.code : 'action-failed';
                runs.push({
                    repository: checkout.label,
                    path: checkout.path,
                    summary: '',
                    output: '',
                    commit: null,
                    conflicts: [],
                    error: { code, message }
                });
            }
        }
        return { runs };
    };

    const stage = async (repository: string, paths: string[], call: Call, staged: boolean) => {
        const checkout = await checkoutOf(repository, call);
        await ask('git.stage', { cwd: checkout.path, paths, staged });
        return { output: { repository: checkout.label, paths } };
    };

    const pull = async (verb: 'Pull' | 'Sync', { repository, strategy, run }: TrackedInput<'git.pull'>, call: Call) => {
        const checkouts = await checkoutsOf(repository, call);
        if (!asksFirst(call)) {
            return {
                output: await runEach(checkouts, repository != null, verb === 'Pull' ? 'pull' : 'sync', () => (strategy == null ? {} : { strategy }), run)
            };
        }
        const statuses = await statusesOf(checkouts);
        return {
            confirmation: {
                title: `${verb} ${quoted(checkouts.map((checkout) => checkout.label))}?`,
                consequences: [
                    ...statuses.map(({ checkout, status }) =>
                        status.upstream === null
                            ? `${checkout.label}: ${branchOf(status)} has no upstream, so nothing is pulled${verb === 'Sync' ? ` and it is published to ${remoteOf(status)}` : ''}.`
                            : `${checkout.label}: ${branchOf(status)} from ${status.upstream}, ${plural(status.behind, 'commit')} behind${verb === 'Sync' ? ` and ${status.ahead} ahead to push` : ''}.`
                    ),
                    'Only a fast-forward: a branch that moved on both sides is refused, and the user decides in the app how it comes together.'
                ]
            }
        };
    };

    const handlers: { [Name in ActionName]?: TrackedHandler<Name> } = {
        'git.status': async ({ repository }, call) => {
            const repos = await allRepos();
            const checkouts = repository == null ? visibleRepos(repos, machine.hiddenRepos()) : [await checkoutOf(repository, call)];
            const worktreePaths =
                repository == null ? new Set<string>() : new Set((await orNull('git.worktree-list', worktreesOf(false)))?.map((entry) => entry.path));
            const repositories = await Promise.all(
                checkouts.map(async (checkout) => {
                    // A path inside the folder that is no repository of its own is read as the one it sits in.
                    const kind: GitRepoKind | 'worktree' =
                        repos.find((repo) => repo.path === checkout.path)?.kind ?? (worktreePaths.has(checkout.path) ? 'worktree' : 'nested');
                    try {
                        return { repository: checkout.label, path: checkout.path, kind, status: await statusOf(checkout), error: null };
                    } catch (error: unknown) {
                        if (repository != null) {
                            throw error;
                        }
                        return {
                            repository: checkout.label,
                            path: checkout.path,
                            kind,
                            status: null,
                            error: messageOf(error, 'Unreadable')
                        };
                    }
                })
            );
            return { output: { repositories } };
        },
        'git.diff': async ({ repository, path, scope, commit, staged, ignoreWhitespace, base }, call) => {
            const checkout = await checkoutOf(repository, call);
            const payload = {
                cwd: checkout.path,
                scope,
                ...(path == null ? {} : { path }),
                ...(commit == null ? {} : { commit }),
                ...(staged == null ? {} : { staged }),
                ...(ignoreWhitespace == null ? {} : { ignoreWhitespace }),
                ...(base == null ? {} : { base })
            };
            if (path == null) {
                return { output: await ask('git.diff', payload) };
            }
            // A daemon of another release checked the patch with its own reader, so a text this build cannot
            // rebuild is asked for whole instead of leaving the diff without the lines between its hunks.
            const whole = hydrateGitDiff(await ask('git.diff', { ...payload, omitNewText: true }));
            return { output: whole ?? (await ask('git.diff', payload)) };
        },
        'git.compare': async ({ repository, from, to, mode }, call) => {
            const checkout = await checkoutOf(repository, call);
            return { output: await ask('git.compare', { cwd: checkout.path, from, to, mode: mode ?? 'merge-base' }) };
        },
        'git.compareCommits': async ({ repository, fromCommit, toCommit, side, skip, pageSize }, call) => {
            const checkout = await checkoutOf(repository, call);
            return { output: await ask('git.compareCommits', { cwd: checkout.path, fromCommit, toCommit, side, skip: skip ?? 0, limit: pageSize ?? 30 }) };
        },
        'git.blob': async ({ repository, commit, path }, call) => {
            const checkout = await checkoutOf(repository, call);
            return { output: await ask('git.blob', { cwd: checkout.path, commit, path }) };
        },
        'git.log': async ({ repository, limit, cursor }, call) => {
            const checkout = await checkoutOf(repository, call);
            return { output: await ask('git.log', { cwd: checkout.path, limit: limit ?? 20, ...(cursor == null ? {} : { cursor }) }) };
        },
        'git.refs': async ({ repository }, call) => ({ output: await ask('git.refs', { cwd: (await checkoutOf(repository, call)).path }) }),
        'git.conflicts': async ({ repository }, call) => ({ output: await ask('git.conflicts', { cwd: (await checkoutOf(repository, call)).path }) }),
        'git.conflict': async ({ repository, path }, call) => ({ output: await ask('git.conflict', { cwd: (await checkoutOf(repository, call)).path, path }) }),
        'git.stage': ({ repository, paths }, call) => stage(repository, paths, call, true),
        'git.unstage': ({ repository, paths }, call) => stage(repository, paths, call, false),
        'git.discard': async ({ repository, paths }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Discard changes to ${plural(paths.length, 'file')} in ${checkout.label}?`,
                        consequences: [filesLine(paths), 'The changes go into a stash, which brings them back until it is dropped.']
                    }
                };
            }
            const { stash } = await ask('git.discard', { cwd: checkout.path, paths });
            return { output: { repository: checkout.label, paths, stash } };
        },
        'git.suggestCommitMessage': async ({ repository, run }, call) => {
            let checkout: Checkout;
            if (repository == null) {
                const { targets } = commitTargets((await statusesOf(await shownRepos())).map(({ checkout: entry, status }) => ({ ...entry, status })));
                if (targets.length !== 1) {
                    throw new ActionRefusal('name-a-repository', 'A message is written from one repository’s staged diff; name the repository.');
                }
                checkout = { path: targets[0]!.path, label: targets[0]!.label };
            } else {
                checkout = await checkoutOf(repository, call);
            }
            const suggestion = await ask('git.suggestMessage', { cwd: checkout.path, actionId: actionIdOf(run) });
            return { output: { repository: checkout.label, ...suggestion } };
        },
        'git.commit': async ({ repository, message, body, push, stageAll, run, amend }, call) => {
            const kind: GitActionKind = push === true ? 'commit-push' : 'commit';
            const extra = { subject: message, ...(body == null || body.trim() === '' ? {} : { body }), ...(amend === true ? { amend: true } : {}) };
            // The panel already weighed where the commit lands and says so; anyone else's commit is weighed here.
            if (repository != null && stageAll != null) {
                return { output: await runEach([await checkoutOf(repository, call)], true, kind, () => ({ ...extra, stageAll }), run) };
            }
            if (amend === true) {
                throw new ActionRefusal('name-a-repository', 'An amend rewrites the last commit of one repository; name the repository.');
            }
            // Named alone, a repository with changes and nothing staged is committed whole, as a folder with one repository is.
            const statuses = await statusesOf(await checkoutsOf(repository, call));
            const { targets: chosen, stageAll: stagesAll } = commitTargets(statuses.map(({ checkout, status }) => ({ ...checkout, status })));
            if (chosen.length === 0) {
                throw new ActionRefusal(
                    'nothing-to-commit',
                    statuses.some(({ status }) => status.files.length > 0)
                        ? 'Nothing is staged, and more than one repository has changes: stage what belongs in the commit first.'
                        : 'There are no changes to commit.'
                );
            }
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Commit “${message}” in ${quoted(chosen.map((target) => target.label))}?`,
                        consequences: chosen.flatMap((target) => {
                            const status = target.status!;
                            const files = changedFiles(status, !stagesAll);
                            return [
                                `${target.label} on ${branchOf(status)}: ${filesLine(files)}${stagesAll ? ', staged first' : ''}.`,
                                ...(push === true ? [`Then pushed to ${remoteOf(status)}.`] : [])
                            ];
                        })
                    }
                };
            }
            return {
                output: await runEach(
                    chosen.map((target) => ({ path: target.path, label: target.label })),
                    repository != null,
                    kind,
                    () => ({ ...extra, stageAll: stagesAll }),
                    run
                )
            };
        },
        'git.fetch': async ({ repository, run }, call) => ({
            output: await runEach(await checkoutsOf(repository, call), repository != null, 'fetch', () => ({}), run)
        }),
        'git.pull': (input, call) => pull('Pull', input, call),
        'git.sync': (input, call) => pull('Sync', input, call),
        'git.push': async ({ repository, force, run }, call) => {
            if (force === true) {
                if (repository == null) {
                    throw new ActionRefusal('name-a-repository', 'A force push overwrites the remote branch of one repository; name the repository.');
                }
                return { output: await runEach([await checkoutOf(repository, call)], true, 'force-push', () => ({}), run) };
            }
            const checkouts = await checkoutsOf(repository, call);
            if (call.actor.kind === 'person' && repository != null) {
                return { output: await runEach(checkouts, true, 'push', () => ({}), run) };
            }
            const statuses = await statusesOf(checkouts);
            // Over the whole folder only what has commits for an upstream it already has; publishing is its own question.
            const ready = statuses.filter(({ status }) => status.branch !== null && (repository != null || (status.upstream !== null && status.ahead > 0)));
            if (ready.length === 0) {
                throw new ActionRefusal('nothing-to-push', 'No repository has commits to push to an upstream.');
            }
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Push ${quoted(ready.map(({ checkout }) => checkout.label))}?`,
                        consequences: ready.map(
                            ({ checkout, status }) => `${checkout.label}: ${plural(status.ahead, 'commit')} of ${branchOf(status)} to ${remoteOf(status)}.`
                        )
                    }
                };
            }
            return {
                output: await runEach(
                    ready.map(({ checkout }) => checkout),
                    repository != null,
                    'push',
                    () => ({}),
                    run
                )
            };
        },
        'git.publishBranch': async ({ repository, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                const status = await statusOf(checkout);
                return {
                    confirmation: {
                        title: `Publish ${branchOf(status)} of ${checkout.label}?`,
                        consequences: [`Pushes ${branchOf(status)} to the remote and sets it as its upstream.`]
                    }
                };
            }
            return { output: await runKind(checkout, 'publish', {}, run) };
        },
        'git.checkout': async ({ repository, branch, stashFirst, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (call.actor.kind === 'person') {
                return { output: await runKind(checkout, 'checkout', { ref: branch, ...(stashFirst === true ? { stash: true } : {}) }, run) };
            }
            const status = await statusOf(checkout);
            const files = changedFiles(status, false);
            const dirty = files.length > 0;
            if (dirty && !call.confirmed) {
                return {
                    confirmation: {
                        title: `Switch ${checkout.label} to ${branch}?`,
                        consequences: [
                            `${checkout.label} has ${plural(files.length, 'changed file')} on ${branchOf(status)}: ${filesLine(files)}.`,
                            'They go into a stash first, which git.popStash brings back.'
                        ]
                    }
                };
            }
            return { output: await runKind(checkout, 'checkout', { ref: branch, ...(dirty ? { stash: true } : {}) }, run) };
        },
        'git.createBranch': async ({ repository, name, run }, call) => ({
            output: await runKind(await checkoutOf(repository, call), 'create-branch', { name }, run)
        }),
        'git.renameBranch': async ({ repository, name, run }, call) => ({
            output: await runKind(await checkoutOf(repository, call), 'rename-branch', { name }, run)
        }),
        'git.deleteBranch': async ({ repository, branch, force, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Delete the branch ${branch} in ${checkout.label}?`,
                        consequences: ['Only a branch git has merged is deleted; one with commits no other branch has is refused.']
                    }
                };
            }
            return { output: await runKind(checkout, 'delete-branch', { ref: branch, ...(force === true ? { force: true } : {}) }, run) };
        },
        'git.merge': async ({ repository, branch, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                const status = await statusOf(checkout);
                return {
                    confirmation: {
                        title: `Merge ${branch} into ${branchOf(status)} in ${checkout.label}?`,
                        consequences: ['A conflict stops the merge halfway; the user resolves it or takes it back in the app.']
                    }
                };
            }
            return { output: await runKind(checkout, 'merge', { ref: branch }, run) };
        },
        'git.rebase': async ({ repository, onto, run }, call) => ({ output: await runKind(await checkoutOf(repository, call), 'rebase', { ref: onto }, run) }),
        'git.stash': async ({ repository, message, run }, call) => ({
            output: await runKind(await checkoutOf(repository, call), 'stash', message == null ? {} : { subject: message }, run)
        }),
        'git.popStash': async ({ repository, stash, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                const { stashes } = await ask('git.refs', { cwd: checkout.path });
                const entry = stashes.find((candidate) => candidate.ref === stash);
                if (!entry) {
                    throw new ActionRefusal('unknown-stash', `${checkout.label} has no stash ${stash}.`);
                }
                return {
                    confirmation: {
                        title: `Take the stash ${stash} back in ${checkout.label}?`,
                        consequences: [
                            `“${entry.message}” is applied to the working tree and dropped once it applied.`,
                            'It can conflict with changes made since.'
                        ]
                    }
                };
            }
            return { output: await runKind(checkout, 'stash-pop', { ref: stash }, run) };
        },
        'git.proposeResolution': async ({ repository, path, run }, call) => ({
            output: await ask('git.resolveAi', { cwd: (await checkoutOf(repository, call)).path, path, actionId: actionIdOf(run) })
        }),
        'git.resolveConflict': async ({ repository, path, content, take, hash }, call) => {
            if ((content == null) === (take == null)) {
                throw new ActionRefusal('invalid-resolution', 'A resolution is either the merged file or one side whole, never both or neither.');
            }
            if (content != null && hash == null) {
                throw new ActionRefusal('invalid-resolution', 'A merged file is written over the digest git.conflict read it at.');
            }
            const checkout = await checkoutOf(repository, call);
            return {
                output: await ask('git.resolve', {
                    cwd: checkout.path,
                    path,
                    ...(content == null ? {} : { content }),
                    ...(take == null ? {} : { take }),
                    ...(hash == null ? {} : { hash })
                })
            };
        },
        'git.operation': async ({ repository, step, run }, call) => {
            const checkout = await checkoutOf(repository, call);
            if (asksFirst(call)) {
                const { operation, files } = await ask('git.conflicts', { cwd: checkout.path });
                if (operation === null) {
                    throw new ActionRefusal('no-operation', `Nothing waits halfway in ${checkout.label}.`);
                }
                return {
                    confirmation: {
                        title: `Take back the ${operation} in ${checkout.label}?`,
                        consequences: [
                            `The checkout goes back to how it was before the ${operation}.`,
                            ...(files.length > 0 ? [`What was resolved in ${filesLine(files.map((file) => file.path))} is lost.`] : [])
                        ]
                    }
                };
            }
            const result = await ask('git.operation', { cwd: checkout.path, actionId: actionIdOf(run), action: step });
            return { output: runOutput(checkout, result) };
        },
        'worktree.list': async () => {
            const nodes = document.getState().views.flatMap(nodesOfView);
            const worktrees = await worktreesOf(true);
            return {
                output: {
                    worktrees: worktrees.map((worktree) => ({
                        branch: worktree.branch,
                        path: worktree.missing ? null : worktree.path,
                        nodes: nodesInWorktree(
                            worktreeSessionsOf(
                                nodes.map((node) => ({
                                    id: node.id,
                                    kind: node.kind,
                                    title: node.title,
                                    ...('cwd' in node && typeof node.cwd === 'string' ? { cwd: node.cwd } : {}),
                                    ...(node.chats === undefined ? {} : { chats: node.chats })
                                }))
                            ),
                            worktree
                        ).map((node) => node.id),
                        from: worktree.from?.branch ?? null,
                        changed: worktree.work?.changed ?? 0,
                        untracked: worktree.work?.untracked ?? 0,
                        ahead: worktree.work?.ahead ?? 0,
                        ...(worktree.tests === undefined ? {} : { tests: worktree.tests }),
                        ...(worktree.size === undefined ? {} : { size: worktree.size })
                    }))
                }
            };
        },
        'worktree.diff': async ({ branch }) => {
            const worktree = await worktreeNamed(branch, false);
            if (worktree.missing) {
                throw new ActionRefusal('worktree-missing', `The folder of ${branch} is gone, so there is nothing to diff.`);
            }
            const base = worktreeBase(worktree);
            const diff = await ask('git.diff', { cwd: worktree.path, scope: 'base', ...(base === undefined ? {} : { base }) });
            return { output: worktreeDiffOutput(branch, worktree, diff) };
        },
        'worktree.create': async ({ branch, base, port }, call) => {
            const folder = projectFolder();
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Create a worktree on ${branch}?`,
                        consequences: [
                            `A checkout of ${basenameOf(folder)} on ${branch}, with the branch made when it does not exist, outside the project folder.`
                        ]
                    }
                };
            }
            const projectId = machine.projectId();
            return {
                output: await ask('git.worktree-add', {
                    repo: folder,
                    branch,
                    ...(base == null ? {} : { base }),
                    ...(port == null ? {} : { port }),
                    ...(projectId === null ? {} : { projectId })
                })
            };
        },
        'worktree.merge': async ({ branch, strategy, message, body, commitFirst, remove, stopAgent, into, run }, call) => {
            const folder = projectFolder();
            const worktree = await worktreeNamed(branch, call.actor.kind !== 'person');
            if (worktree.missing) {
                throw new ActionRefusal('worktree-missing', `The folder of ${branch} is gone, so there is nothing to merge.`);
            }
            const loose = (worktree.work?.changed ?? 0) + (worktree.work?.untracked ?? 0);
            const target = into ?? worktree.from?.branch ?? null;
            if (asksFirst(call)) {
                return {
                    confirmation: {
                        title: `Merge the worktree ${branch} into ${target ?? 'the branch it was made from'}?`,
                        consequences: [
                            `${plural(worktree.work?.ahead ?? 0, 'commit')} ${strategy === 'squash' ? 'squashed into one commit' : 'with a merge commit'}.`,
                            ...(loose > 0 ? [`${plural(loose, 'uncommitted file')} committed first.`] : []),
                            'A conflict stops the merge halfway for the user; the worktree and its branch stay.'
                        ]
                    }
                };
            }
            const title = document
                .getState()
                .views.flatMap(nodesOfView)
                .find((node) => node.id === worktree.nodeId)?.title;
            const subject = message ?? defaultSubject(title ?? null, branch);
            const commits = commitFirst ?? (call.actor.kind !== 'person' && loose > 0);
            const result = await ask('git.worktree-merge', {
                repo: folder,
                path: worktree.path,
                actionId: actionIdOf(run),
                strategy,
                subject,
                ...(body == null ? {} : { body }),
                ...(commits ? { commitFirst: true } : {}),
                ...(remove === true ? { remove: true } : {}),
                ...(stopAgent === true ? { stopAgent: true } : {}),
                ...(into == null ? {} : { into })
            });
            return {
                output: {
                    branch,
                    into: result.into ?? target,
                    strategy,
                    summary: result.summary,
                    output: result.output,
                    ...(result.cwd === undefined ? {} : { cwd: result.cwd }),
                    ...(result.conflicts === undefined ? {} : { conflicts: result.conflicts }),
                    ...(result.removed === undefined ? {} : { removed: result.removed }),
                    ...(result.branchDeleted === undefined ? {} : { branchDeleted: result.branchDeleted }),
                    ...(result.kept === undefined ? {} : { kept: result.kept })
                }
            };
        },
        'worktree.remove': async ({ path, branch, force, stopAgent }) => {
            const worktree = (await worktreesOf(false)).find((candidate) => candidate.path === path);

            if (!worktree) {
                throw new ActionRefusal('unknown-worktree', `${path} is not a worktree of this project.`);
            }

            // What the person agreed to lose was the work on that branch, and `force` would take whatever is there now.
            if (worktree.branch !== branch) {
                throw new ActionRefusal('worktree-changed', `${path} is on ${worktree.branch} now, not on ${branch}.`);
            }

            const result = await ask('git.worktree-remove', {
                repo: projectFolder(),
                path,
                ...(force === true ? { force: true } : {}),
                ...(stopAgent === true ? { stopAgent: true } : {})
            });

            return { output: { branch: worktree.branch, branchDeleted: result.branchDeleted ?? null, branchCommit: result.branchCommit ?? null } };
        },
        'operation.cancel': async ({ operationId }, call) => {
            const mine = [...running].filter(([, { actor }]) => sameActor(actor, call.actor)).map(([run]) => run);
            if (operationId !== null && !operationId.startsWith(GIT_OPERATION)) {
                throw new ActionRefusal(
                    'unknown-operation',
                    `${operationId} is not a git run of this window; an agent or team start is its agent's to cancel.`
                );
            }
            const run = operationId?.slice(GIT_OPERATION.length) ?? null;
            if (run !== null && call.actor.kind !== 'person' && !mine.includes(run)) {
                throw new ActionRefusal('not-yours', `${operationId} is not a git run you started.`);
            }
            const runs = run === null ? mine : [run];
            const operations = [];
            for (const each of runs) {
                const going = running.get(each);
                if (going?.stoppable === false) {
                    operations.push({
                        operationId: `${GIT_OPERATION}${each}`,
                        status: 'left' as const,
                        detail: 'Git cannot stop halfway here, so it goes on.'
                    });
                    continue;
                }
                if (going) {
                    going.canceled = true;
                }
                await ask('git.cancel', { actionId: each });
                operations.push({
                    operationId: `${GIT_OPERATION}${each}`,
                    status: going ? ('cancelled' as const) : ('over' as const),
                    detail: going
                        ? 'git stopped where it stood. Nothing is rolled back: what already reached a remote or a branch stays.'
                        : 'It was no longer running.'
                });
            }
            return { output: { operations } };
        }
    };

    /*
     * Every git run goes out under an id, so it can be canceled while it goes. Whoever gave none gets
     * one here, and the run is remembered under its caller until it answers.
     */
    const tracked =
        <Name extends ActionName>(name: Name, handler: ActionHandler<void, Name>): ActionHandler<void, Name> =>
        async (input, call) => {
            const run = (input as { run?: string | null }).run ?? machine.runId();
            running.set(run, { actor: call.actor, canceled: false, stoppable: name !== 'git.operation' });
            try {
                return await handler({ ...input, run }, call);
            } finally {
                running.delete(run);
            }
        };
    return Object.fromEntries(
        Object.entries(handlers).map(([name, handler]) => [
            name,
            'run' in ACTION_DEFINITIONS[name as ActionName].input.shape ? tracked(name as ActionName, handler as ActionHandler<void, ActionName>) : handler
        ])
    ) as ActionHandlers<void>;
}
