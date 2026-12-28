import { mkdir, realpath, rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { KeyedSerializer } from '@adecore/utils/async';
import { fileExists } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import type { GitRepo, GitReposResult, UncopiedFile, Worktree, WorktreeWork } from '@ruimte/contracts';
import { homeFolder } from '@ruimte/service/home';
import { ClientSinks } from '../client-sinks.ts';
import { errorText } from '../error-text.ts';
import type { SessionSink } from '../wire.ts';
import { trustGitFolder } from './bare-repository.ts';
import { checkpointIndexFile, folderKey } from './checkpoints.ts';
import { existingGitPaths } from './conflict.ts';
import type { NewWorktree } from './ignored-copies.ts';
import { localBranch, parseWorktreeList, withOperationBranches, type Listed } from './refs.ts';
import { cachedRepos } from './repo-cache.ts';
import { GitError, READ_ONLY_GIT, git, gitOrThrow as run, runGit, toplevel, verifyRev } from './run.ts';
import { parsePorcelain, resolveBase } from './status.ts';
import type { WorktreeAgent, WorktreeAgents } from './worktree-merge.ts';
import { WorktreeRegister, type WorktreeRecord } from './worktree-register.ts';
import { WorktreeSetRegister } from './worktree-set-register.ts';
import { clearSubmodules, countOwnSubmoduleCommits, initSubmodules } from './worktree-submodules.ts';

// Branch names carry slashes; the folder name must not.
export function safeName(branch: string): string {
    return branch.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'branch';
}

// More workers than this make a checkout slower again on macOS.
const MAX_CHECKOUT_WORKERS = 6;

// The files git leaves in a worktree's git dir while an operation waits halfway, with the word a person knows it by.
const OPERATIONS: ReadonlyArray<{ path: string; name: string }> = [
    { path: 'rebase-merge', name: 'rebase' },
    { path: 'rebase-apply', name: 'rebase' },
    { path: 'MERGE_HEAD', name: 'merge' },
    { path: 'CHERRY_PICK_HEAD', name: 'cherry-pick' },
    { path: 'REVERT_HEAD', name: 'revert' }
];

interface WorktreeOrigin {
    projectId?: string;
    nodeId?: string;
    madeBy: 'verb' | 'client' | 'fork';
    /* Whether an agent asked for it that works for another machine. */
    untrusted?: boolean;
}

/* The worktree of a branch, and what a new one lacks. */
interface AddedWorktree {
    worktree: Worktree;
    /* False when the branch already had one and that one was answered. */
    created: boolean;
    /* The submodules left empty. */
    skipped?: string[];
    /* The ignored files the project gives every new worktree that did not arrive. */
    uncopied?: UncopiedFile[];
}

interface RemoveOptions {
    force?: boolean;
    keepBranch?: boolean;
    /* Stops the agents working in the worktree first instead of refusing while one is in a turn. */
    stopAgent?: boolean;
    /* The branch this worktree was just merged into. Work counts against it, and commits whose content a squash put there are none. */
    mergedInto?: string;
}

export interface WorktreeState {
    entry: Listed | null;
    /* The register key, which is the path git reported when the worktree was made. */
    key: string | null;
    record: WorktreeRecord | undefined;
    missing: boolean;
    work: WorktreeWork;
    target: string | null;
    label: string;
}

interface RemoveResult {
    branchDeleted: boolean;
    branchCommit?: string;
}

/* Tracked changes and untracked files out of `status --porcelain=v2 -z`, one per file. */
export function countStatus(output: string): { changed: number; untracked: number } {
    const { entries } = parsePorcelain(output);
    const untracked = entries.filter((entry) => entry.untracked).length;
    return { changed: entries.length - untracked, untracked };
}

export function workSentence(branch: string, work: WorktreeWork, target: string | null): string {
    const parts = [
        `${work.changed} uncommitted ${work.changed === 1 ? 'file' : 'files'}`,
        `${work.untracked} new ${work.untracked === 1 ? 'file' : 'files'}`,
        `${work.ahead} ${work.ahead === 1 ? 'commit' : 'commits'} that ${target ?? 'no other branch'} lacks`
    ];
    const operation = work.operation === undefined ? '' : `, and a ${work.operation} stopped halfway`;
    return `${branch} holds ${parts[0]}, ${parts[1]} and ${parts[2]}${operation}`;
}

/* Whether `name` is a branch in the folder a branch `folder` would be, on a disk that may not tell capitals apart. */
function isUnder(name: string, folder: string): boolean {
    return name.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
}

/* Git keeps a branch as a file under `refs/heads`, so `fix` and `fix/lexer` cannot both exist, nor `fix` and `Fix` on most Macs. */
function collides(name: string, taken: ReadonlySet<string>): boolean {
    return [...taken].some((other) => other.toLowerCase() === name.toLowerCase() || isUnder(other, name) || isUnder(name, other));
}

/*
 * The name, or the first of name-2, name-3 that no branch takes, also as a folder of the other. A name below a taken
 * branch (`fix/lexer` beside `fix`) stays below it whatever the suffix, so its slashes go first.
 */
export function freeBranch(base: string, taken: ReadonlySet<string>): string {
    if (!collides(base, taken)) {
        return base;
    }

    const flat = [...taken].some((other) => isUnder(base, other)) ? base.replaceAll('/', '-') : base;

    if (!collides(flat, taken)) {
        return flat;
    }

    for (let suffix = 2; ; suffix++) {
        const candidate = `${flat}-${suffix}`;

        if (!collides(candidate, taken)) {
            return candidate;
        }
    }
}

/* The branch a worktree has out and the one it was made on, once each. */
function branchesOf(entry: Listed | null, record: WorktreeRecord | undefined): string[] {
    return [...new Set([entry?.branch, record?.branch].filter((name): name is string => typeof name === 'string'))];
}

export function hasWork(work: WorktreeWork): boolean {
    return work.changed + work.untracked + work.ahead > 0 || work.operation !== undefined;
}

/*
 * Refuses while one of these agents is in a turn, or with `stop` ends every one whose CLI or shell runs. Answers how
 * many it stopped.
 */
export async function stopOrRefuse(
    host: WorktreeAgents,
    agents: readonly WorktreeAgent[],
    label: string,
    stop: boolean,
    onStop: (nodeId: string) => void = () => undefined
): Promise<number> {
    const working = agents.filter((agent) => agent.working).length;

    if (working > 0 && !stop) {
        throw new GitError(
            'agent-working',
            working === 1 ? `An agent is still working in ${label}. Stop it first.` : `${working} agents are still working in ${label}. Stop them first.`
        );
    }

    const live = stop ? agents.filter((agent) => agent.live) : [];

    for (const { nodeId } of live) {
        onStop(nodeId);
        await host.stop(nodeId);
    }

    return live.length;
}

/* Chooses the port of a new worktree: the one a person typed when it is still free. */
type ChoosePort = (projectId: string, path: string, wanted?: number) => Promise<number | null>;

/* What the worktrees need to know of work that came from another machine, which a folder cut from it carries along. */
interface ForeignWork {
    /* The local branches whose work another machine sent. */
    branches(): readonly string[];
    /* The folders made from such work, whatever branch they are on now. */
    folders(): readonly string[];
    /* Writes down a folder, and the branch it is on, as one this machine never vouched for. */
    untrust(path: string, branch: string): Promise<void>;
}

/*
 * Worktrees of a repository, kept outside it so the repository itself stays clean:
 * `<worktree folder>/<repo name>-<hash of its path>/<branch>`, with `worktrees.json` in `$RUIMTE_HOME/worktrees`.
 * The worktree folder is that same folder until a person on the machine picks another, which only new worktrees follow.
 * Git is the truth about which worktrees exist; the register adds where each was made from and for
 * which node. Nothing in here removes a worktree that holds work unless it is told to with force.
 */
export class Worktrees {
    readonly root: string;
    private readonly checkpointsRoot: string;
    private readonly checkoutRoot: () => string | null;
    private readonly agents: WorktreeAgents;
    private readonly foreign: ForeignWork | undefined;
    private readonly now: () => number;
    private readonly listRepos: (folder: string) => Promise<GitReposResult>;
    readonly sets: WorktreeSetRegister;
    private readonly sinks = new ClientSinks();
    private readonly removed = new Set<(path: string) => void>();
    private copyFiles: (worktree: NewWorktree) => Promise<UncopiedFile[]> = async () => [];
    private choosePort: ChoosePort = async () => null;
    // One removal at a time per repository, so two clients never inspect the same worktree against each other's half-done work.
    private readonly locks = new KeyedSerializer();
    // One per repository, since a register only makes the writes of its own instance wait for each other.
    private readonly registers = new Map<string, WorktreeRegister>();

    constructor(
        home: string,
        /* The agents of the machine, so a removal can tell whether one is still working in the folder. */
        agents: WorktreeAgents,
        now: () => number = Date.now,
        // Where new checkouts go, read for each one; null keeps them beside the register.
        checkoutRoot: () => string | null = () => null,
        foreign?: ForeignWork,
        // The repositories of a project folder, as the git panel lists them.
        listRepos: (folder: string) => Promise<GitReposResult> = cachedRepos
    ) {
        this.listRepos = listRepos;
        this.agents = agents;
        this.foreign = foreign;
        this.checkoutRoot = checkoutRoot;
        this.root = homeFolder(home, 'worktrees');
        this.checkpointsRoot = homeFolder(home, 'checkpoints');
        this.sets = new WorktreeSetRegister(join(this.root, 'sets'));
        this.now = now;
    }

    /* Where new checkouts go: the folder a person on the machine picked, else beside the register. */
    checkoutFolder(): string {
        return this.checkoutRoot() ?? this.root;
    }

    subscribe(clientId: string, sink: SessionSink): () => void {
        return this.sinks.subscribe(clientId, sink);
    }

    /* Hears the path of every worktree this daemon removed, for what is kept about it elsewhere. */
    onRemoved(listener: (path: string) => void): void {
        this.removed.add(listener);
    }

    /* Says what puts the ignored files a person chose into every worktree made from here on. */
    provideFiles(copy: (worktree: NewWorktree) => Promise<UncopiedFile[]>): void {
        this.copyFiles = copy;
    }

    /* Says what chooses the port of every worktree made from here on. */
    providePorts(choose: ChoosePort): void {
        this.choosePort = choose;
    }

    /* The port of a worktree or worktree set just made. It stands without one when none could be chosen; a launch there asks again. */
    async givePort(projectId: string | undefined, path: string, wanted?: number): Promise<number | null> {
        if (projectId === undefined) {
            return null;
        }

        try {
            return await this.choosePort(projectId, path, wanted);
        } catch (e) {
            console.warn(`Choosing a port for ${path} failed:`, errorText(e));

            return null;
        }
    }

    /* The repositories of a project folder as the git panel lists them; empty when it holds none. */
    async repos(folder: string): Promise<GitRepo[]> {
        return (await this.repoList(folder)).repos;
    }

    /* `repos` with whether the panel's cap left some out, which a worktree set must not do silently. */
    async repoList(folder: string): Promise<GitReposResult> {
        return await this.listRepos(folder);
    }

    /*
     * Every worktree git lists beside the main checkout of each repository of a folder, and the paths the daemon
     * made for them wherever the worktree folder was then, from one run of git and one read of the register per
     * repository. A check of where a write may go holds the two against each other, and asks this on every save.
     */
    async listedAndMade(folder: string): Promise<{ listed: string[]; made: string[] }> {
        const found = await this.repos(folder);
        const repos = found.map((repo) => repo.path);
        const outside = new Set(found.filter((repo) => repo.outside === true).map((repo) => repo.path));
        const sets = await this.sets.read(folder);
        const setMembers = new Set([...sets.values()].flatMap((record) => record.members.map((member) => member.path)));
        const lists = await Promise.all(
            (repos.length === 0 ? [folder] : repos).map(async (repo) => {
                try {
                    const { main, entries } = await this.read(repo);
                    const listedPaths = entries.map((entry) => entry.path);
                    const madePaths = [...(await this.registerOf(main).read()).keys()];

                    // A repository a person added outside the project is shared with every project that added it; only the worktrees of this folder's sets are its own.
                    if (outside.has(repo)) {
                        return { main, listed: listedPaths.filter((path) => setMembers.has(path)), made: madePaths.filter((path) => setMembers.has(path)) };
                    }

                    return { main, listed: listedPaths, made: madePaths };
                } catch (error) {
                    if (error instanceof GitError && repos.length > 0) {
                        return null;
                    }

                    throw error;
                }
            })
        );
        const mains = new Set<string>();
        const listed = new Set<string>();
        const made = new Set<string>();

        for (const list of lists) {
            // A repository a person made a worktree of inside the project folder is found twice, once from each checkout.
            if (list === null || mains.has(list.main)) {
                continue;
            }

            mains.add(list.main);
            list.listed.forEach((path) => listed.add(path));
            list.made.forEach((path) => made.add(path));
        }

        // The folder a set's agent starts in is no checkout git lists, and the daemon made every one of them.
        for (const path of sets.keys()) {
            listed.add(path);
            made.add(path);
        }

        return { listed: [...listed], made: [...made] };
    }

    /*
     * The main checkout of the repository a folder is in, and the worktrees the register made for an
     * agent's node. A worktree a person made themselves is not among them; null outside a repository.
     */
    async agentWorktrees(folder: string): Promise<{ main: string; paths: string[] } | null> {
        try {
            const { main } = await this.read(folder);
            const records = await this.registerOf(main).read();

            return { main, paths: [...records].filter(([, record]) => record.madeBy !== 'client' && record.nodeId !== undefined).map(([path]) => path) };
        } catch (error) {
            if (error instanceof GitError) {
                return null;
            }

            throw error;
        }
    }

    registerOf(main: string): WorktreeRegister {
        const known = this.registers.get(main);

        if (known !== undefined) {
            return known;
        }

        const register = new WorktreeRegister(join(this.root, folderKey(main)));
        this.registers.set(main, register);

        return register;
    }

    /* Every worktree of the repository, or only those at `paths`, each written as this list answered it before. */
    async list(repo: string, options: { inspect?: boolean; paths?: readonly string[] } = {}): Promise<Worktree[]> {
        const { main, entries } = await this.read(repo);
        const records = await this.registerOf(main).read();
        const asked = options.paths === undefined ? null : new Set(options.paths);
        const wanted = (path: string): boolean => asked === null || asked.has(path);
        // Only the rows are narrowed: `inspect` needs every entry, or a submodule commit another worktree holds too counts as work.
        const rows = entries.filter((entry) => wanted(entry.path));
        const listed = await Promise.all(
            rows.map(async (entry): Promise<Worktree> => {
                const record = records.get(entry.path);
                const missing = entry.prunable || !(await fileExists(entry.path));
                return {
                    path: entry.path,
                    branch: entry.branch ?? '(detached)',
                    ...(record ? recordFields(record) : {}),
                    ...(missing ? { missing: true } : {}),
                    ...(entry.locked ? { locked: true } : {}),
                    ...(options.inspect ? { work: (await this.inspect(main, entries, entry, record, missing)).work } : {})
                };
            })
        );
        // A register entry whose worktree git no longer knows still has a branch with work on it, until that branch goes too.
        const known = new Set(entries.map((entry) => entry.path));
        for (const [path, record] of records) {
            if (!wanted(path) || known.has(path) || !(await this.branchExists(main, record.branch))) {
                continue;
            }
            listed.push({
                path,
                branch: record.branch,
                ...recordFields(record),
                missing: true,
                ...(options.inspect ? { work: (await this.inspect(main, entries, null, record, true)).work } : {})
            });
        }
        return listed;
    }

    /* The top of the checkout a folder is in, and the main checkout of its repository. */
    async checkoutOf(folder: string): Promise<{ root: string; main: string }> {
        const [root, { main }] = await Promise.all([toplevel(folder), this.read(folder)]);

        return { root, main };
    }

    /* The local branches, so a new one can be named clear of them. */
    async branches(repo: string): Promise<string[]> {
        const top = await toplevel(repo);
        const output = await run(['branch', '--list', '--format=%(refname:short)'], top);
        return output.split('\n').filter((line) => line !== '');
    }

    /*
     * The worktree for a branch, made when missing; a branch that does not exist yet is created from
     * HEAD of the checkout `repo` is in. What it was made from goes in the register: that checkout's
     * branch, and the commit the new branch shares with it. An agent never lands in a worktree the
     * register gives to another node; a person may open any.
     */
    async add(repo: string, branch: string, origin: WorktreeOrigin = { madeBy: 'client' }, options: MakeOptions = {}): Promise<AddedWorktree> {
        const { main } = await this.read(repo);
        return await this.locks.run(main, async () => {
            const { entries } = await this.read(repo);
            const existing = entries.find((entry) => entry.path !== main && entry.branch === branch);
            if (existing === undefined) {
                return await this.make(repo, main, entries, branch, origin, options);
            }
            const record = (await this.registerOf(main).read()).get(existing.path);
            if (origin.madeBy !== 'client' && record?.nodeId !== undefined && record.nodeId !== origin.nodeId) {
                throw new GitError('worktree-taken', `The worktree of ${branch} belongs to ${record.nodeId}; name another branch.`);
            }
            return { worktree: { path: existing.path, branch, ...(record ? recordFields(record) : {}) }, created: false };
        });
    }

    /*
     * A worktree on a new branch named `name`, or name-2, name-3 when that is taken. The name is picked
     * and the worktree made under the repository lock, so two agents started at once never share one.
     */
    async addFresh(repo: string, name: string, origin: WorktreeOrigin, options: MakeOptions = {}): Promise<AddedWorktree> {
        const { main } = await this.read(repo);
        return await this.locks.run(main, async () => {
            const { entries } = await this.read(repo);
            const taken = new Set([...(await this.branches(main)), ...entries.map((entry) => basename(entry.path))]);
            return await this.make(repo, main, entries, freeBranch(name, taken), origin, options);
        });
    }

    private async make(
        repo: string,
        main: string,
        entries: readonly Listed[],
        branch: string,
        origin: WorktreeOrigin,
        options: MakeOptions
    ): Promise<AddedWorktree> {
        await this.refuseOtherCapitals(main, branch);

        const register = this.registerOf(main);
        const branchExists = await this.branchExists(main, branch);
        const based = options.base === undefined ? null : await this.resolveBase(repo, main, options.base, branchExists);
        const dir = options.path === undefined ? join(this.checkoutFolder(), folderKey(main)) : dirname(options.path);
        await mkdir(dir, { recursive: true, mode: 0o700 });
        // Git answers real paths, and the register is keyed on what git answers.
        const realDir = await realpath(dir);
        const path = options.path === undefined ? await freeFolder(realDir, branch, entries, await register.read()) : join(realDir, basename(options.path));
        const fromBranch = based?.branch ?? (await git(['rev-parse', '--abbrev-ref', 'HEAD'], repo))?.trim();
        const head = based?.commit ?? (await git(['rev-parse', 'HEAD'], repo))?.trim();
        const fork = branchExists && head ? (await git(['merge-base', `refs/heads/${branch}`, head], repo))?.trim() : head;
        const hooks = options.hooksOff === true ? ['-c', 'core.hooksPath=/dev/null'] : [];
        // Before the folder exists: a branch cut from work another machine sent holds those files.
        const cutFromCheckout = based === null && !branchExists;
        const foreign = cutFromCheckout
            ? await this.checkoutIsForeign(repo, main, fromBranch, head)
            : await this.startsFromForeignWork(main, branchExists ? branch : null, based?.commit ?? null);

        if (foreign) {
            await this.foreign!.untrust(path, branch);
        }
        await options.beforeAdd?.(path, branch);
        // Run in the main checkout, so a new branch names its start: HEAD of the checkout it was made from.
        const added = await runGit(
            [
                ...hooks,
                ...(await checkoutWorkers(main)),
                ...(branchExists ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, ...(head ? [head] : [])])
            ],
            main
        );

        if (added.code !== 0) {
            throw await this.takeBack(main, path, branchExists || !head ? null : { name: branch, commit: head }, added);
        }

        const record: WorktreeRecord | null = fork
            ? {
                  branch,
                  from: { ...(fromBranch && fromBranch !== 'HEAD' ? { branch: fromBranch } : {}), commit: fork },
                  ...(origin.projectId === undefined ? {} : { projectId: origin.projectId }),
                  ...(origin.nodeId === undefined ? {} : { nodeId: origin.nodeId }),
                  madeBy: origin.madeBy,
                  branchMade: !branchExists,
                  madeAt: this.now()
              }
            : null;
        if (record) {
            await register.put(path, record);
        }
        const skipped = await initSubmodules(await toplevel(repo), path, branch);
        // Before anyone hears of the worktree, so a chat or a task never starts in one that still waits for its files.
        const uncopied = await this.copyFiles({
            path,
            main,
            repo,
            ...(origin.projectId === undefined ? {} : { projectId: origin.projectId }),
            foreign: foreign || origin.untrusted === true || options.beforeAdd !== undefined
        });
        // The members of a set share the port of the set's folder.
        const port = options.path === undefined ? await this.givePort(origin.projectId, path, options.port) : null;
        this.announce(main);

        return {
            worktree: { path, branch, ...(record ? recordFields(record) : {}), ...(port === null ? {} : { port }) },
            created: true,
            ...(skipped.length === 0 ? {} : { skipped }),
            ...(uncopied.length === 0 ? {} : { uncopied })
        };
    }

    /* Tells whoever keeps something about a worktree, or the folder of a set, that it is gone. */
    wasRemoved(path: string): void {
        this.removed.forEach((listener) => listener(path));
    }

    /* Tries the ignored files of a worktree this daemon made again; the ones that arrived before stay as they are. */
    async copyFilesAgain(path: string, projectId: string): Promise<UncopiedFile[]> {
        const { root, main } = await this.checkoutOf(path);

        if (!(await this.registerOf(main).read()).has(root)) {
            throw new GitError('worktree-not-found', `${path} is no worktree Ruimte made.`);
        }

        const foreign = this.foreign?.folders().some((folder) => isWithin(folder, root)) ?? false;

        return await this.locks.run(main, () => this.copyFiles({ path: root, main, repo: main, projectId, foreign }));
    }

    /*
     * Takes back what a failed `worktree add` left: a hook that fails after the checkout leaves the whole worktree, and
     * any other failure the branch it had just made. Answers the error to throw.
     */
    private async takeBack(
        main: string,
        path: string,
        made: { name: string; commit: string } | null,
        added: { stdout: string; stderr: string }
    ): Promise<GitError> {
        const said = added.stderr.trim();
        // Git names the commit on stdout once it checked out, and sends a hook's own output to stderr. Without that line a checkout at the path is someone else's.
        const checkedOut = added.stdout.trim() !== '';
        const standing = checkedOut ? (await this.read(main)).entries.find((entry) => entry.path === path) : undefined;
        let left = '';

        if (standing !== undefined) {
            await this.removeCheckout(main, standing, false, true).catch((e: unknown) => {
                left = ` Taking it back failed: ${errorText(e)}`;
            });
        }

        // Only while it is where this call put it; a branch that is still checked out git refuses to delete itself.
        if (made !== null && (await verifyRev(`refs/heads/${made.name}`, main)) === made.commit) {
            await runGit(['branch', '-D', made.name], main);
        }

        return new GitError(
            'git-failed',
            standing === undefined
                ? said || 'git worktree failed'
                : `A hook of the repository failed, so the new worktree was not kept. Git said: ${said || 'nothing'}${left}`
        );
    }

    /*
     * Whether a branch cut from this checkout as it stands holds another machine's work. Its commit alone does not say:
     * once a person fast-forwarded their own branch onto such work, that branch and the foreign one share a tip.
     */
    private async checkoutIsForeign(checkout: string, main: string, branch: string | undefined, head: string | undefined): Promise<boolean> {
        if (this.foreign === undefined) {
            return false;
        }

        const top = await toplevel(checkout);

        if (this.foreign.folders().some((folder) => isWithin(folder, top))) {
            return true;
        }

        return branch === undefined || branch === 'HEAD'
            ? await this.startsFromForeignWork(main, null, head ?? null)
            : this.foreign.branches().includes(branch);
    }

    /*
     * Whether the branch about to be checked out, or the commit a new one starts at, is the tip of a branch
     * that another machine's work arrived on: a recorded one, or any remote ref this machine keeps for a result.
     */
    private async startsFromForeignWork(main: string, existing: string | null, commit: string | null): Promise<boolean> {
        if (this.foreign === undefined || (existing === null && commit === null)) {
            return false;
        }
        const refs = (await git(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'], main)) ?? '';
        const recorded = new Set(this.foreign.branches().map((name) => `refs/heads/${name}`));
        const tips = new Map<string, string>();
        for (const line of refs.split('\n')) {
            const [ref, sha] = line.split(' ');
            if (ref !== undefined && sha !== undefined) {
                tips.set(ref, sha);
            }
        }
        const foreignTips = new Set([...tips].filter(([ref]) => ref.startsWith('refs/remotes/ruimte-') || recorded.has(ref)).map(([, sha]) => sha));
        const started = [commit, existing === null ? null : (tips.get(`refs/heads/${existing}`) ?? null)];
        return started.some((sha) => sha !== null && foreignTips.has(sha));
    }

    /* The commit a new branch starts at, found before anything is made; the local branch name it was given by, when it was one. */
    private async resolveBase(repo: string, main: string, base: string, branchExists: boolean): Promise<{ commit: string; branch: string | null }> {
        if (branchExists) {
            throw new GitError('branch-exists', 'A base only applies to a new branch.');
        }
        const branch = await localBranch(main, base);
        const commit =
            branch === null
                ? ((await verifyRev(`refs/remotes/${base}^{commit}`, repo)) ?? (await verifyRev(`${base}^{commit}`, repo)))
                : await verifyRev(`refs/heads/${branch}^{commit}`, repo);

        if (commit === null) {
            throw new GitError('ref-not-found', `${base} is not a branch, tag or commit of this repository.`);
        }

        return { commit, branch };
    }

    /*
     * Writes down the node a worktree was made for, once the node has an id. A worktree a person made
     * stays theirs when an agent lands in it, or that agent could merge the person's work as its own.
     */
    async claim(repo: string, path: string, nodeId: string): Promise<void> {
        const { main } = await this.read(repo);
        let changed = false;
        await this.registerOf(main).update((records) => {
            const record = records.get(path);
            if (record && record.madeBy !== 'client' && record.nodeId !== nodeId) {
                records.set(path, { ...record, nodeId });
                changed = true;
            }
        });
        if (changed) {
            this.announce(main);
        }
    }

    /*
     * Removes a worktree and, when the register says the daemon made its branch, that branch. Without
     * force a worktree holding work is refused with the counts, and so is a locked one; a branch is
     * deleted without force only when every commit on it is on the target already.
     */
    async remove(repo: string, path: string, options: RemoveOptions = {}): Promise<RemoveResult> {
        const { main } = await this.read(repo);
        return await this.locks.run(main, async () => {
            await this.settleAgents(main, path, options.stopAgent === true);
            return await this.removeHeld(main, path, options);
        });
    }

    /* Refuses while an agent is in a turn in the worktree, or stops the agents there when told to. */
    private async settleAgents(main: string, path: string, stop: boolean): Promise<void> {
        const { entry, record, label } = await this.describe(main, path);
        if (entry === null) {
            return;
        }
        await stopOrRefuse(this.agents, this.agents.in(entry.path, record?.nodeId), label, stop);
    }

    /*
     * Runs work that inspects and changes the worktrees of a repository while no removal or merge of
     * another client does, with the main checkout it resolved to.
     */
    async exclusive<T>(repo: string, work: (main: string) => Promise<T>): Promise<T> {
        const { main } = await this.read(repo);
        return await this.locks.run(main, () => work(main));
    }

    /*
     * What the daemon knows about one worktree right now: the entry git lists (null when only the
     * register still has its branch), its register record, and the work it holds against its target,
     * or against the branch `against` names.
     */
    async describe(main: string, path: string, against?: string): Promise<WorktreeState> {
        const { entries } = await this.read(main);
        const records = await this.registerOf(main).read();
        const wanted = resolve(path);
        const entry = entries.find((candidate) => candidate.path !== main && resolve(candidate.path) === wanted) ?? null;
        const key = entry?.path ?? [...records.keys()].find((candidate) => resolve(candidate) === wanted) ?? null;
        const record = key === null ? undefined : records.get(key);
        if (entry === null && (record === undefined || !(await this.branchExists(main, record.branch)))) {
            if (key !== null) {
                await this.registerOf(main).delete(key);
            }
            throw new GitError('worktree-not-found', `${path} is not a worktree of ${main}`);
        }
        const missing = entry === null || entry.prunable || !(await fileExists(entry.path));
        const { work, target } = await this.inspect(main, entries, entry, record, missing, against);
        return { entry, key, record, missing, work, target, label: entry?.branch ?? record?.branch ?? basename(wanted) };
    }

    /* Every checkout of the repository, the main one first, with the branch each has out. */
    async checkouts(repo: string): Promise<Array<{ path: string; branch: string | null }>> {
        return (await this.porcelain(repo)).filter((entry) => !entry.prunable).map((entry) => ({ path: entry.path, branch: entry.branch }));
    }

    /* `remove` for a caller that already holds the repository through `exclusive`. */
    async removeHeld(main: string, path: string, options: RemoveOptions = {}): Promise<RemoveResult> {
        const { entry, key, record, missing, work: counted, target, label } = await this.describe(main, path, options.mergedInto);

        // Before the counts and whatever `force` says: they never cover what a folder git forgot still holds.
        if (entry === null && key !== null && (await fileExists(key))) {
            throw folderStays(label, key);
        }

        // A squash leaves the branch's commits off the target while their content is on it; that is not work to lose.
        const squashed =
            options.mergedInto !== undefined &&
            counted.ahead > 0 &&
            entry !== null &&
            entry.branch !== null &&
            (await this.contentsIn(main, branchesOf(entry, record), options.mergedInto));
        const others = squashed ? (await this.checkouts(main)).map((checkout) => checkout.path).filter((other) => other !== entry.path) : [];
        const work = squashed ? { ...counted, ahead: await countOwnSubmoduleCommits(entry.path, others) } : counted;
        if (!options.force && hasWork(work)) {
            throw new GitError('worktree-has-work', `${workSentence(label, work, target)}. Remove it with force to lose that.`);
        }
        if (!options.force && entry?.locked) {
            throw new GitError('worktree-locked', `${label} is locked with "git worktree lock". Remove it with force to override the lock.`);
        }

        if (entry !== null) {
            await this.removeCheckout(main, entry, missing, options.force === true);
        }

        const branch = this.branchToDelete(entry, record, options.keepBranch);
        let result: RemoveResult = { branchDeleted: false };
        if (branch !== null && (await this.branchExists(main, branch)) && (work.ahead === 0 || options.force)) {
            const commit = (await git(['rev-parse', `refs/heads/${branch}`], main))?.trim();
            // -D even when merged: -d asks whether HEAD of the main checkout has it, which is not the target the count was against.
            const deleted = await runGit(['branch', '-D', branch], main);
            result = deleted.code === 0 ? { branchDeleted: true, ...(commit ? { branchCommit: commit } : {}) } : { branchDeleted: false };
        }

        if (key !== null) {
            await this.registerOf(main).delete(key);
        }
        await rm(join(this.checkpointsRoot, checkpointIndexFile(entry?.path ?? resolve(path))), { force: true });
        this.wasRemoved(entry?.path ?? resolve(path));
        this.announce(main);
        return result;
    }

    /*
     * Whether everything a branch changed is on the target already, whatever else the target gained:
     * merging it would leave the target's tree as it is. A squash resolved differently from the branch
     * is not, and then deleting the branch would lose its version.
     */
    private async contentIn(main: string, branch: string, target: string): Promise<boolean> {
        const merged = await runGit(['merge-tree', '--write-tree', `refs/heads/${target}`, `refs/heads/${branch}`], main);
        const tree = (await git(['rev-parse', `refs/heads/${target}^{tree}`], main))?.trim();
        return merged.code === 0 && tree !== undefined && merged.stdout.split('\n')[0]?.trim() === tree;
    }

    /* `contentIn` for every one of these branches that still exists. */
    private async contentsIn(main: string, branches: readonly string[], target: string): Promise<boolean> {
        for (const branch of branches) {
            if ((await this.branchExists(main, branch)) && !(await this.contentIn(main, branch, target))) {
                return false;
            }
        }

        return true;
    }

    /* The main checkout of the repository a path is in, and every other worktree git lists. */
    private async read(repo: string): Promise<{ main: string; entries: Listed[] }> {
        const entries = await this.porcelain(repo);
        const main = entries[0]?.path;
        if (main === undefined) {
            throw new GitError('not-a-repo', `${repo} is not inside a git repository`);
        }
        return { main, entries: entries.slice(1) };
    }

    /* Asks git once, without a `toplevel` first: a merge reads the list many times, and a process is
       what costs on Windows. Code 128 is git's answer outside a repository. */
    private async porcelain(repo: string): Promise<Listed[]> {
        const listed = await runGit(['worktree', 'list', '--porcelain'], repo);
        if (listed.code === 128) {
            throw new GitError('not-a-repo', `${repo} is not inside a git repository`);
        }
        if (listed.code !== 0) {
            throw new GitError('git-failed', listed.stderr.trim() || 'git worktree failed');
        }

        const entries = parseWorktreeList(listed.stdout);
        const main = entries[0]?.path;

        // A git folder that stands apart from its checkout, which `git clone --separate-git-dir` makes, is its own main path.
        if (main !== undefined && !(await fileExists(join(main, '.git')))) {
            await trustGitFolder(main);
        }

        return await withOperationBranches(entries);
    }

    /* On a disk that ignores capitals `fix` and `Fix` are one branch, and two worktrees on it overwrite each other's commits. */
    private async refuseOtherCapitals(main: string, branch: string): Promise<void> {
        const names = (await run(['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads'], main)).split('\n');
        const other = names.find((name) => name.toLowerCase() === branch.toLowerCase());

        if (other !== undefined && !names.includes(branch)) {
            throw new GitError('branch-exists', `There is already a branch ${other}, which differs from ${branch} only in capitals. Pick another name.`);
        }
    }

    private async branchExists(main: string, branch: string): Promise<boolean> {
        return (await verifyRev(`refs/heads/${branch}`, main)) !== null;
    }

    /*
     * What the commits are counted against: the branch the worktree was made from while it exists,
     * then the repository's base, then the commit it was made from. Null only for a repository with
     * none of those, where a commit counts when no other branch has it.
     */
    private async targetOf(main: string, record: WorktreeRecord | undefined): Promise<string | null> {
        if (record?.from.branch !== undefined && (await this.branchExists(main, record.from.branch))) {
            return record.from.branch;
        }
        const base = await resolveBase(main);
        // The base is remembered for a while, and may be gone by now.
        if (base !== null && (await verifyRev(`${base}^{commit}`, main)) !== null) {
            return base;
        }
        if (record && (await verifyRev(`${record.from.commit}^{commit}`, main)) !== null) {
            return record.from.commit;
        }
        return null;
    }

    private async inspect(
        main: string,
        entries: readonly Listed[],
        entry: Listed | null,
        record: WorktreeRecord | undefined,
        missing: boolean,
        against?: string
    ): Promise<{ work: WorktreeWork; target: string | null }> {
        const target = against ?? (await this.targetOf(main, record));
        const targetRef = against === undefined ? target : `refs/heads/${against}`;
        // HEAD and every branch the worktree is or was on: a rebase that stopped leaves HEAD on the target while the branch still holds the commits.
        const branches = branchesOf(entry, record);
        // Git writes zeros for the HEAD of a branch without a commit.
        const tips: string[] = entry?.head && !/^0+$/.test(entry.head) ? [entry.head] : [];
        for (const name of branches) {
            if (await this.branchExists(main, name)) {
                tips.push(`refs/heads/${name}`);
            }
        }
        // A count git cannot make throws: read as none, it would let a removal take the commits along.
        const count = async (args: string[]): Promise<number> => Number.parseInt(await run(['rev-list', '--count', ...args], main), 10);
        let ahead = 0;
        let behind = 0;
        if (tips.length > 0) {
            // `--branches` takes an exclude by its short name and ignores one that starts with `refs/heads/`.
            const not = targetRef === null ? [...branches.map((name) => `--exclude=${name}`), '--branches'] : [targetRef];
            ahead = await count([...tips, '--not', ...not]);
            behind = targetRef === null ? 0 : await count([targetRef, '--not', ...tips]);
        }
        const moved = behind > 0 ? { behind } : {};
        if (missing || entry === null) {
            return { work: { changed: 0, untracked: 0, ahead, ...moved }, target };
        }
        // The other members of a worktree set inside this one are checkouts of their own, not files of it.
        const nested = await this.sets.nestedIn(entry.path);
        const [status, operation, inSubmodules] = await Promise.all([
            // A submodule with changes, or with commits its pointer does not hold yet, is work too, whatever its `ignore` setting hides.
            run(
                ['status', '--porcelain=v2', '-z', '-uall', '--ignore-submodules=none', '--', '.', ...nested.map((path) => `:(exclude)${path}`)],
                entry.path,
                READ_ONLY_GIT
            ),
            this.operationIn(entry.path),
            countOwnSubmoduleCommits(entry.path, [main, ...entries.map((other) => other.path).filter((path) => path !== entry.path)])
        ]);
        const { changed, untracked } = countStatus(status);
        return { work: { changed, untracked, ahead: ahead + inSubmodules, ...(operation === null ? {} : { operation }), ...moved }, target };
    }

    async operationIn(path: string): Promise<string | null> {
        const present = await existingGitPaths(
            path,
            OPERATIONS.map((operation) => operation.path)
        );
        return OPERATIONS.find((operation) => present.has(operation.path))?.name ?? null;
    }

    private async removeCheckout(main: string, entry: Listed, missing: boolean, force: boolean): Promise<void> {
        // Git refuses a worktree whose submodules hold a checkout.
        if (!missing && !(await clearSubmodules(entry.path, force))) {
            throw await this.refusal(main, entry, '');
        }
        // Without a person's force git does the last check itself, which closes the gap between the count and the removal.
        const flags = !force ? [] : entry.locked ? ['--force', '--force'] : ['--force'];
        const removed = await runGit(['worktree', 'remove', ...flags, entry.path], main);
        if (removed.code === 0) {
            return;
        }
        if (missing && !entry.locked) {
            // A git that cannot remove a worktree whose folder is gone still prunes it; prune only touches entries in that state.
            await run(['worktree', 'prune'], main);
            return;
        }
        // Git forgets a worktree also when it could not delete all of its folder, such as files a container left as root.
        if (!(await this.read(main)).entries.some((candidate) => candidate.path === entry.path)) {
            throw folderStays(entry.branch ?? basename(entry.path), entry.path, removed.stderr.trim());
        }
        if (!force) {
            throw await this.refusal(main, entry, removed.stderr.trim());
        }
        throw new GitError('git-failed', removed.stderr.trim() || 'git worktree remove failed');
    }

    /* Why a worktree stays that held no work when it was counted: the work it holds now, else what git said. */
    private async refusal(main: string, entry: Listed, said: string): Promise<GitError> {
        const { work, target, label } = await this.describe(main, entry.path);

        return hasWork(work)
            ? new GitError('worktree-has-work', `${workSentence(label, work, target)}. Remove it with force to lose that.`)
            : new GitError('worktree-refused', said || 'git would not remove the worktree');
    }

    /*
     * The branch that goes with a worktree: the one the register made, only while the worktree is
     * still on it, since an agent that switched branches inside it leaves two names and neither is
     * safe to guess. A branch the register does not know, or one that existed before its worktree,
     * goes only when asked for explicitly.
     */
    private branchToDelete(entry: Listed | null, record: WorktreeRecord | undefined, keepBranch: boolean | undefined): string | null {
        if (keepBranch === true) {
            return null;
        }
        if (record && (record.branchMade || keepBranch === false)) {
            return entry === null || entry.branch === record.branch ? record.branch : null;
        }
        return keepBranch === false ? (entry?.branch ?? null) : null;
    }

    announce(main: string): void {
        this.sinks.emit({ event: 'git.worktrees', payload: { repo: main } });
    }
}

/* Where a new branch starts: a branch, a tag or a commit. */
interface MakeOptions {
    base?: string;
    /* Runs no hook of the repository while the checkout is made, for a tree that came from elsewhere. */
    hooksOff?: boolean;
    /* Called with the folder before git makes it, so a caller can write it down before anything of it exists. */
    beforeAdd?: (path: string, branch: string) => Promise<void>;
    /* Where the checkout goes instead of `<worktree folder>/<repo key>/<branch>`, for a member of a worktree set. */
    path?: string;
    /* The port a person typed for it. */
    port?: number;
}

function folderStays(label: string, path: string, reason = ''): GitError {
    return new GitError(
        'worktree-refused',
        `Git no longer knows the worktree of ${label}, but its folder is still at ${path}. Delete the folder, then remove the worktree again.${reason === '' ? '' : ` ${reason}`}`
    );
}

/*
 * The folder of a new worktree: the branch's name, or the first of name-2, name-3 that nothing on disk and no other
 * worktree has. `fix/lexer` and `fix-lexer` make the same name, and git refuses one it lists even when the folder is gone.
 */
async function freeFolder(dir: string, branch: string, entries: readonly Listed[], records: ReadonlyMap<string, WorktreeRecord>): Promise<string> {
    const recorded = [...records].filter(([, record]) => record.branch !== branch).map(([path]) => path);
    const taken = new Set([...entries.map((entry) => entry.path), ...recorded].map((path) => path.toLowerCase()));

    for (let suffix = 1; ; suffix++) {
        const path = join(dir, suffix === 1 ? safeName(branch) : `${safeName(branch)}-${suffix}`);

        if (!taken.has(path.toLowerCase()) && !(await fileExists(path))) {
            return path;
        }
    }
}

/* Git writes the files of a checkout one at a time unless told otherwise; the person's own number stands. */
async function checkoutWorkers(main: string): Promise<string[]> {
    const own = await git(['config', '--get', 'checkout.workers'], main);

    return own === null ? ['-c', `checkout.workers=${Math.min(MAX_CHECKOUT_WORKERS, availableParallelism())}`] : [];
}

function recordFields(record: WorktreeRecord): Pick<Worktree, 'from' | 'projectId' | 'nodeId' | 'madeAt'> {
    return {
        from: record.from,
        ...(record.projectId === undefined ? {} : { projectId: record.projectId }),
        ...(record.nodeId === undefined ? {} : { nodeId: record.nodeId }),
        madeAt: record.madeAt
    };
}
