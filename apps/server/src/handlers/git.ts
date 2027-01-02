import { dirname, resolve } from 'node:path';
import { CodedError } from '@adecore/agents';
import { ANSWER_TIMEOUT_MS, type AgentKind, type GitActionKind, type GitActionPhase, type GitActionResult, type GitWorkingAgent } from '@ruimte/contracts';
import type { Area } from '../area.ts';
import { bestEffort } from '../best-effort.ts';
import type { MachineHome } from '../disk/machine-home.ts';
import { type Dispatcher, type UsageCount } from '../dispatcher.ts';
import { refuseOutside } from '../fs/within.ts';
import { GitActions } from '../git/actions.ts';
import { authorPictures } from '../git/author-pictures.ts';
import { blameFile } from '../git/blame.ts';
import { fetchBundle, makeBundle, type BundleStore } from '../git/bundles.ts';
import { readCapabilities } from '../git/capabilities.ts';
import type { CheckpointService } from '../git/checkpoints.ts';
import { cloneRepository } from '../git/clone.ts';
import { compareBranches, compareCommits, readSnapshot } from '../git/compare.ts';
import { abortOperation, readConflict, readConflicts, resolveConflict, runOperation } from '../git/conflict.ts';
import { diffCheckout, diffCommit, diffFile } from '../git/diff.ts';
import { findCommits } from '../git/find-commits.ts';
import { IdentityReader } from '../git/identity.ts';
import type { IgnoredCopies } from '../git/ignored-copies.ts';
import { listIgnoredFiles } from '../git/ignored.ts';
import { readLog } from '../git/log.ts';
import { suggestMessage } from '../git/message.ts';
import type { OneShotOptions } from '../git/one-shot.ts';
import { listRefs, readRefCommit } from '../git/refs.ts';
import { cachedRepos } from '../git/repo-cache.ts';
import { resolveWithAgent } from '../git/resolve-ai.ts';
import { GitError, toplevel, type LeftOut } from '../git/run.ts';
import { discardPaths, stagePaths, unstagePaths } from '../git/stage.ts';
import type { GitStatusWatcher } from '../git/status-watcher.ts';
import { mergeBaseWith } from '../git/status.ts';
import type { WorktreeMerge } from '../git/worktree-merge.ts';
import type { WorktreePorts } from '../git/worktree-ports.ts';
import type { WorktreeSets } from '../git/worktree-sets.ts';
import type { WorktreeTestStore } from '../git/worktree-tests.ts';
import type { Worktrees } from '../git/worktrees.ts';
import type { OneShotPlace } from '../peer/worker/one-shot-place.ts';
import type { CommitOrigins } from '../provenance/commit-origins.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { ShortTextModels } from '../short-text/model.ts';
import { withinLimit } from '../timers.ts';
import { sendEvent, type ClientConnection } from '../wire.ts';

export interface GitDeps {
    worktrees: Worktrees;
    sets: WorktreeSets;
    tests: Pick<WorktreeTestStore, 'describeAll'>;
    merges: WorktreeMerge;
    /* Notes which chat a commit came from. */
    origins: Pick<CommitOrigins, 'draft' | 'committed' | 'resumed'>;
    statuses: GitStatusWatcher;
    providers: ProviderRegistry;
    machineHome: Pick<MachineHome, 'refuse' | 'refuseHolding' | 'stateWithin'>;
    bundles: BundleStore;
    checkpoints: Pick<CheckpointService, 'take' | 'head'>;
    /* The agents in a turn on the files of these checkouts. */
    workingAgents(checkouts: readonly string[]): Promise<GitWorkingAgent[]>;
    ignoredCopies: Pick<IgnoredCopies, 'read' | 'save'>;
    ports: Pick<WorktreePorts, 'offer' | 'requireFree' | 'save' | 'describeAll'>;
    folderOf(projectId: string): Promise<string | null>;
    /* Whether a checkout lies in a folder made from another machine's work. */
    untrusted(path: string): boolean;
    /* Writes down a folder this machine never vouched for, before git makes it. */
    untrustFolder(path: string, branch: string): Promise<void>;
    oneShotPlace: Pick<OneShotPlace, 'cwdFor'>;
    /* The machine's text model, which writes commit messages and conflict proposals when it has a pick. */
    textModels: Pick<ShortTextModels, 'choice' | 'prepare'>;
}

// Without `cwdFor` the CLI runs in the checkout itself, also in one made from another machine's work.
type AgentRunOptions = OneShotOptions & Required<Pick<OneShotOptions, 'onSpawn' | 'cwdFor'>>;

const GIT_ACTION_COUNTERS: Readonly<Partial<Record<GitActionKind, readonly UsageCount[]>>> = {
    commit: ['git.commits'],
    'commit-push': ['git.commits', 'git.pushes'],
    push: ['git.pushes'],
    'force-push': ['git.pushes'],
    publish: ['git.pushes'],
    pull: ['git.pulls'],
    sync: ['git.pulls', 'git.pushes']
};

function progressTo(client: ClientConnection, cwd: string, actionId: string) {
    return (phase: GitActionPhase, line: string): void => {
        sendEvent(client, 'git.progress', { cwd, actionId, phase, line });
    };
}

/*
 * A status answers before the client gives up on it, so a person reads what is slow instead of a dropped request.
 * The run itself goes on, and reaches whoever watches the checkout once it is done.
 */
function inTime<T>(work: Promise<T>): Promise<T> {
    return withinLimit(
        work,
        ANSWER_TIMEOUT_MS,
        () => new GitError('git-failed', `Git takes longer than ${ANSWER_TIMEOUT_MS / 1000} seconds to read this folder.`)
    );
}

export function gitArea(deps: GitDeps): Area {
    const { statuses, worktrees } = deps;

    return {
        name: 'git',
        sources: [statuses, worktrees],
        holders: [statuses],
        // A transfer that broke off starts over on a new bundle, so nobody reads the old one again.
        closed: (clientId) => bestEffort('Removing the bundles of a client that went', deps.bundles.letGo(clientId)),
        handlers: (dispatcher) => registerRequests(dispatcher, deps)
    };
}

function registerRequests(dispatcher: Dispatcher, deps: GitDeps): void {
    const {
        worktrees,
        sets,
        tests,
        merges,
        origins,
        statuses,
        providers,
        machineHome,
        bundles,
        checkpoints,
        ignoredCopies,
        ports,
        folderOf,
        untrusted,
        untrustFolder,
        oneShotPlace,
        textModels
    } = deps;
    // A checkout may hold the home, so what runs over all of it leaves the machine's state out and keeps the open folders.
    const leftOut: LeftOut = (top) => machineHome.stateWithin(top);
    const actions = new GitActions(leftOut);
    const identities = new IdentityReader();

    // Judged before any git runs, like the file requests: a client asks about folders, never about the machine's own state.
    const refuse = async (...folders: string[]): Promise<void> => {
        await Promise.all(folders.map((folder) => machineHome.refuse(folder)));
    };

    // A file is named relative to the root of its checkout, which may hold the home, so each is judged where it really lies.
    const refuseFiles = async (cwd: string, paths: readonly string[]): Promise<void> => {
        await machineHome.refuse(cwd);
        const top = await toplevel(cwd);
        await Promise.all(paths.map((path) => machineHome.refuseHolding(resolve(top, path))));
    };

    dispatcher.register('git.worktree-add', async (payload) => {
        const { repo, branch, projectId, base, port } = payload;
        await refuse(repo);

        if (projectId !== undefined && port !== undefined) {
            await ports.requireFree(projectId, port);
        }

        return await worktrees.add(
            repo,
            branch,
            { madeBy: 'client', ...(projectId === undefined ? {} : { projectId }) },
            { ...(base === undefined ? {} : { base }), ...(port === undefined ? {} : { port }) }
        );
    });

    dispatcher.register('git.worktree-list', async (payload) => {
        await refuse(payload.repo);

        const listed = await worktrees.list(payload.repo, {
            inspect: payload.inspect === true,
            ...(payload.paths === undefined ? {} : { paths: payload.paths })
        });

        return { worktrees: ports.describeAll(payload.inspect === true ? await tests.describeAll(listed) : listed) };
    });

    dispatcher.register('git.worktree-remove', async (payload) => {
        await refuse(payload.repo, payload.path);

        return await worktrees.remove(payload.repo, payload.path, { force: payload.force, keepBranch: payload.keepBranch, stopAgent: payload.stopAgent });
    });

    dispatcher.register('git.worktree-merge', async (payload, client) => {
        await refuse(payload.repo, payload.path);
        return await merges.merge(payload, progressTo(client, payload.path, payload.actionId));
    });

    dispatcher.register('git.worktree-abort', async (payload) => {
        await refuse(payload.cwd);
        await abortOperation(payload.cwd);

        return {};
    });

    dispatcher.register('git.worktreeSets', async (payload) => {
        await refuse(payload.folder);

        const listed = await sets.list(payload.folder, { loose: payload.loose });

        return { sets: await Promise.all(listed.map(async (set) => ({ ...set, members: await tests.describeAll(set.members) }))) };
    });

    dispatcher.register('git.worktreeSetRemove', async (payload) => {
        await refuse(payload.folder, payload.path);
        await sets.remove(payload.folder, payload.path, { force: payload.force, stopAgent: payload.stopAgent });

        return {};
    });

    dispatcher.register('git.status', async (payload) => {
        await refuse(payload.cwd);
        await refuseOutside(payload.cwd, payload.within);

        return await inTime(statuses.status(payload.cwd));
    });

    dispatcher.register('git.workingAgents', async (payload) => {
        await refuse(...payload.paths);

        return { agents: await deps.workingAgents(payload.paths) };
    });

    dispatcher.register('git.watch', async (payload, client) => {
        const watching = async () => {
            await statuses.watch(client.id, payload.cwd, refuse(payload.cwd));
            if (client.closed) {
                statuses.detachAll(client.id);
                return {};
            }
            // Read after the watch is up, so a write in between is in this status or reported after it.
            return payload.status === true ? { status: await statuses.status(payload.cwd) } : {};
        };

        return await inTime(watching());
    });

    dispatcher.register('git.unwatch', (payload, client) => {
        statuses.unwatch(client.id, payload.cwd);
        return {};
    });

    dispatcher.register('git.diff', async (payload) => {
        await refuseFiles(payload.cwd, payload.path === undefined ? [] : [payload.path]);
        await refuseOutside(payload.cwd, payload.within);

        if (payload.scope === 'commit' && payload.path === undefined) {
            return await diffCommit(payload.cwd, payload.commit ?? 'HEAD', leftOut);
        }
        if (payload.scope === 'base' && payload.path === undefined) {
            return await diffCheckout(payload.cwd, await mergeBaseWith(payload.cwd, payload.base), leftOut);
        }
        if (payload.path === undefined) {
            throw new CodedError('bad-request', 'A diff of this scope needs a path.');
        }
        const options = {
            scope: payload.scope,
            staged: payload.staged ?? false,
            ignoreWhitespace: payload.ignoreWhitespace ?? false,
            ...(payload.omitNewText === true ? { omitNewText: true } : {}),
            ...(payload.commit ? { commit: payload.commit } : {})
        };
        // Only a diff against the base reads the merge base, and finding it costs git runs.
        const mergeBase = payload.scope === 'base' ? await mergeBaseWith(payload.cwd, payload.base) : null;
        return await diffFile(payload.cwd, payload.path, options, mergeBase);
    });

    dispatcher.register('git.compare', async (payload) => {
        await refuse(payload.cwd);
        return await compareBranches(payload.cwd, payload.from, payload.to, payload.mode, leftOut);
    });

    dispatcher.register('git.compareCommits', async (payload) => {
        await refuse(payload.cwd);
        return await compareCommits(payload.cwd, payload.fromCommit, payload.toCommit, payload.side, payload.skip, payload.limit);
    });

    dispatcher.register('git.blob', async (payload) => {
        await refuseFiles(payload.cwd, [payload.path]);
        return await readSnapshot(payload.cwd, payload.commit, payload.path);
    });

    dispatcher.register('git.blame', async (payload) => {
        await refuseFiles(payload.cwd, [payload.path]);
        return await blameFile(payload.cwd, payload.path);
    });

    dispatcher.register('git.identity', async (payload) => {
        await refuse(...payload.paths);
        return identities.read(payload.paths);
    });

    // A person's handoff is theirs to vouch for, except for work this machine never vouched for itself: that stays so where it goes.
    dispatcher.register('git.bundle', async (payload, client) => {
        await machineHome.refuse(payload.path);
        const id = crypto.randomUUID();
        bundles.admit(client.id, id);
        const made = await makeBundle(bundles, checkpoints, payload, id).catch(async (error: unknown) => {
            await bundles.discard(id);
            throw error;
        });
        await bundles.keep(made.bundleId, client.id);
        if (client.closed) {
            await bundles.letGo(client.id);
        }
        return untrusted(payload.path) ? { ...made, untrusted: true } : made;
    });

    dispatcher.register('git.bundlePut', async (payload) => ({
        received: await bundles.receive(payload.bundleId, payload.offset, Buffer.from(payload.data, 'base64'), payload.total)
    }));

    dispatcher.register('git.fetchBundle', async (payload) => {
        const folder = await folderOf(payload.projectId);
        if (folder === null) {
            throw new CodedError('project-not-found', `No project ${payload.projectId} is on this machine`);
        }
        return fetchBundle(bundles, worktrees, folder, payload, payload.untrusted === true ? untrustFolder : undefined);
    });

    dispatcher.register('git.stage', async (payload) => {
        await refuseFiles(payload.cwd, payload.paths);
        await (payload.staged ? stagePaths(payload.cwd, payload.paths) : unstagePaths(payload.cwd, payload.paths));

        return {};
    });

    dispatcher.register('git.discard', async (payload) => {
        await refuseFiles(payload.cwd, payload.paths);
        return await discardPaths(payload.cwd, payload.paths);
    });

    dispatcher.register('git.refs', async (payload) => {
        await refuse(payload.cwd);
        return await listRefs(payload.cwd);
    });

    dispatcher.register('git.ref-commit', async (payload) => {
        await refuse(payload.cwd);
        return await readRefCommit(payload.cwd, payload.ref);
    });

    dispatcher.register('git.repos', async (payload) => {
        await refuse(payload.folder);
        return await cachedRepos(payload.folder, payload.fresh === true);
    });

    dispatcher.register('git.log', async (payload) => {
        await refuse(payload.cwd);
        await refuseOutside(payload.cwd, payload.within);
        return await readLog(payload.cwd, payload.limit, payload.cursor, payload.withBody);
    });

    dispatcher.register('git.findCommits', async ({ cwd, folder, hashes }) => {
        await refuse(cwd, ...(folder === undefined ? [] : [folder]));
        return { commits: await findCommits(cwd, folder, hashes) };
    });

    dispatcher.register('git.authors', async (payload) => {
        await refuse(payload.cwd);
        return { authors: await authorPictures.authorsOf(payload.cwd) };
    });

    dispatcher.register('git.capabilities', () => readCapabilities(providers, textModels.choice()?.provider));

    dispatcher.register(
        'git.action',
        async (payload, client) => {
            await refuse(payload.cwd);
            const run = (): Promise<GitActionResult> => actions.run(payload, progressTo(client, payload.cwd, payload.actionId));

            if (payload.kind !== 'commit' && payload.kind !== 'commit-push') {
                return await run();
            }

            const draft = await origins.draft(payload.cwd, payload.stageAll === true);

            try {
                return await run();
            } finally {
                await origins.committed(draft, payload.amend === true);
            }
        },
        { count: (payload) => GIT_ACTION_COUNTERS[payload.kind] ?? [] }
    );

    /*
     * A person's client putting a project on this machine: the folder is judged like a file request's
     * path, before git makes it. Not on a peer's list, and no agent reaches it.
     */
    dispatcher.register('git.clone', async (payload, client) => {
        await Promise.all([machineHome.refuse(payload.path), machineHome.refuse(dirname(payload.path))]);
        const slot = actions.claim(payload.actionId);
        let canceled = false;
        try {
            return await cloneRepository({
                url: payload.url,
                path: payload.path,
                job: {
                    hold: (kill) =>
                        slot.hold(() => {
                            canceled = true;
                            kill();
                        }),
                    get canceled() {
                        return canceled;
                    }
                },
                onProgress: progressTo(client, payload.path, payload.actionId)
            });
        } finally {
            slot.release();
        }
    });

    dispatcher.register('git.ignoredFiles', async (payload) => {
        await refuse(payload.cwd);
        return listIgnoredFiles(payload.cwd);
    });

    dispatcher.register('git.worktreeFiles', (payload) => ignoredCopies.read(payload.projectId));

    dispatcher.register('git.worktreeFilesSave', ({ projectId, ...choice }) => {
        ignoredCopies.save(projectId, choice);

        return {};
    });

    dispatcher.register('git.worktreeFilesCopy', async (payload) => {
        await refuse(payload.path);

        return { uncopied: await worktrees.copyFilesAgain(payload.path, payload.projectId) };
    });

    dispatcher.register('git.worktreePort', ({ projectId, port }) => ports.offer(projectId, port));

    dispatcher.register('git.worktreePortSave', ({ projectId, ...settings }) => {
        ports.save(projectId, settings);

        return {};
    });

    dispatcher.register('git.cancel', (payload) => {
        actions.cancel(payload.actionId);
        merges.cancel(payload.actionId);
        return {};
    });

    dispatcher.register('git.conflicts', async (payload) => {
        await refuse(payload.cwd);
        return await readConflicts(payload.cwd);
    });

    dispatcher.register('git.conflict', async (payload) => {
        await refuseFiles(payload.cwd, [payload.path]);
        return await readConflict(payload.cwd, payload.path);
    });

    dispatcher.register(
        'git.resolve',
        async (payload) => {
            await refuseFiles(payload.cwd, [payload.path]);
            return { remaining: await resolveConflict(payload) };
        },
        { count: ['git.conflictsResolved'] }
    );

    dispatcher.register('git.operation', async (payload, client) => {
        await refuse(payload.cwd);
        const result = await runOperation(payload.cwd, payload.action, payload.actionId, progressTo(client, payload.cwd, payload.actionId));

        if (payload.action === 'continue') {
            await origins.resumed(payload.cwd);
        }

        return result;
    });

    /* An agent CLI behind a cancellable action: `git.cancel` with its id kills what it spawned. */
    const runAgent = async <T>(actionId: string, provider: AgentKind | undefined, run: (options: AgentRunOptions) => Promise<T>): Promise<T> => {
        const job = actions.claim(actionId);
        try {
            // The machine's pick answers when it has one; a hint that disagrees is refused there.
            const writer = await textModels.prepare(provider);

            return await run({
                ...(provider ? { provider } : {}),
                ...(writer ? { writer } : {}),
                cwdFor: (folder: string) => oneShotPlace.cwdFor(folder),
                onSpawn: (kill) => job.hold(kill)
            });
        } finally {
            job.release();
        }
    };

    dispatcher.register('git.resolveAi', async (payload) => {
        await refuseFiles(payload.cwd, [payload.path]);

        return await runAgent(payload.actionId, payload.provider, async (options) =>
            resolveWithAgent(payload.cwd, payload.path, await readConflicts(payload.cwd), providers, options)
        );
    });

    dispatcher.register('git.suggestMessage', async (payload) => {
        await refuse(payload.cwd);
        return await runAgent(payload.actionId, payload.provider, (options) => suggestMessage(payload.cwd, providers, options));
    });
}
