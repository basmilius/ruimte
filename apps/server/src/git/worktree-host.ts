import { basename } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import type { GitDiffResult, GitRepo, UncopiedFile, Worktree, WorktreeMergePayload, WorktreeMergeResult, WorktreeSet } from '@ruimte/contracts';
import { realOrNull } from '../disk/real-path.ts';
import { diffCheckout } from './diff.ts';
import type { MergeProposalAnswer, MergeProposalAsk, MergeProposals } from './merge-proposals.ts';
import { GitError } from './run.ts';
import { mergeBaseWith } from './status.ts';
import type { PlannedHooks, WorktreeMerge } from './worktree-merge.ts';
import type { MadeWorktreeSet, WorktreeSets, WorktreeSetWant } from './worktree-sets.ts';
import type { WorktreeTestStore } from './worktree-tests.ts';
import type { Worktrees } from './worktrees.ts';

let merges = 0;

/*
 * A worktree a tool asks for: a new branch named after a title, or the branch it was given. Without `base` a new
 * branch starts at HEAD of `from`, a checkout of the same repository, else of the folder the worktree is made of.
 * `untrusted` says the agent that asks works for another machine.
 */
export type WorktreeWant = ({ fresh: string } | { branch: string }) & { base?: string; from?: string; untrusted?: boolean };

interface WantedWorktree {
    worktree: Worktree;
    created: boolean;
    /* The ignored files of the project that did not arrive in it. */
    uncopied?: UncopiedFile[];
}

/* The repositories of a project folder, as far as a node that starts in it goes. */
export interface CheckoutHost {
    /* The made worktrees of every repository of the folder; empty when it holds none. */
    paths(folder: string): Promise<string[]>;
    /* The local branches of the repository the folder is in; null when it is in none. */
    branches(folder: string): Promise<string[] | null>;
    /* The repositories of a project folder as the git panel lists them; empty when it holds none. */
    repos(folder: string): Promise<GitRepo[]>;
    /* The top of the checkout a folder is in and the main checkout of its repository; null when it is in none. */
    checkoutOf(folder: string): Promise<{ root: string; main: string } | null>;
    /* The worktree that has a branch of the repository out, the main checkout left aside; null when none has. */
    worktreeOn(folder: string, branch: string): Promise<string | null>;
    /*
     * A worktree under the machine's worktrees folder, made from HEAD when the branch is new. `fresh`
     * is always a new one, on the first free branch after that name; `branch` takes that branch and
     * may answer a worktree it already has, unless that one was made for another node.
     */
    add(folder: string, want: WorktreeWant, projectId: string): Promise<WantedWorktree>;
    /* Writes the node a worktree was made for into the register, once the node exists. */
    claim(folder: string, path: string, nodeId: string): Promise<void>;
    /* Takes back a worktree this call made, when the write it was made for is refused. */
    remove(folder: string, path: string): Promise<unknown>;
    /* A worktree set over every repository of a project folder, on a new branch, or the one given when it is free everywhere. */
    addSet(folder: string, want: WorktreeSetWant, projectId: string): Promise<MadeWorktreeSet>;
    claimSet(folder: string, path: string, nodeId: string): Promise<void>;
    /* Takes back a set this call made, whatever it holds. */
    removeSet(folder: string, path: string): Promise<unknown>;
    /* The set whose folder holds a path; null when none does. */
    setOf(path: string): Promise<WorktreeSet | null>;
}

/* A merge as an agent asks for it. */
export type AgentMerge = Omit<WorktreeMergePayload, 'actionId' | 'stopAgent' | 'commitFirst' | 'into' | 'remove'>;

/*
 * A worktree of one of a project's repositories: `repo` is the label the git panel shows, `checkout` where the project holds
 * the repository, `main` its main checkout, and `outside` says a person added the repository from outside the project folder.
 */
export type RepoWorktree = Worktree & { repo: string; checkout: string; main: string; outside?: boolean };

export interface ProjectWorktrees {
    worktrees: RepoWorktree[];
    /* The project holds more repositories than Ruimte looks in, so worktrees may be missing. */
    truncated: boolean;
}

export interface WorktreeHost {
    /* The worktrees of every repository of a project folder, with how the tests in each went; refused with `not-a-repo` when it holds none. */
    list(folder: string): Promise<ProjectWorktrees>;
    /* Everything a worktree holds over where it was made from, uncommitted and untracked files included. */
    diff(path: string, base: string | undefined): Promise<GitDiffResult>;
    /* The hooks of the repository this merge would run, refused where the merge would refuse before it starts. */
    hooks(payload: AgentMerge): Promise<PlannedHooks>;
    /* The files this merge would conflict in, refused where the merge would refuse before it starts. */
    predict(payload: AgentMerge): Promise<string[]>;
    /* The worktree set whose folder holds a path; null when none does. */
    setOf(path: string): Promise<WorktreeSet | null>;
    /*
     * Merges a worktree under the limits an agent is held to: its loose work committed first, only
     * into a clean checkout, a conflict taken back and refused, no agent stopped and nothing removed.
     */
    merge(payload: AgentMerge): Promise<WorktreeMergeResult>;
    /* Holds a merge whose hooks the agent may not run on its own for a person's answer on a card in its chat. */
    propose(chatId: string, payload: AgentMerge, hooks: PlannedHooks): Promise<MergeProposalAnswer>;
}

const AGENT_LIMITS = { cleanTarget: true, abortOnConflict: true } as const;

/* What the `worktree` tool reaches git through: the same register, diff and merge a person's panel uses. */
export function worktreeHost(
    worktrees: Worktrees,
    merge: WorktreeMerge,
    proposals: MergeProposals,
    sets: WorktreeSets,
    tests: Pick<WorktreeTestStore, 'describeAll'>
): WorktreeHost {
    const run = (payload: AgentMerge, hooks?: string): Promise<WorktreeMergeResult> =>
        merge.merge({ ...payload, actionId: `tool-merge-${++merges}`, commitFirst: true }, () => undefined, {
            ...AGENT_LIMITS,
            ...(hooks === undefined ? {} : { hooks })
        });
    const hooksOf = (payload: AgentMerge): Promise<PlannedHooks> => merge.hooks({ ...payload, commitFirst: true }, AGENT_LIMITS);
    const asked = async ({ repo, path }: AgentMerge): Promise<MergeProposalAsk['worktree']> => {
        const [worktree] = await tests.describeAll(await worktrees.list(repo, { inspect: true, paths: [path] }));
        const base = worktree?.from?.branch ?? worktree?.from?.commit;

        return {
            path,
            ...(base === undefined ? {} : { base }),
            ...(worktree?.size === undefined ? {} : { size: worktree.size }),
            ...(worktree?.tests === undefined ? {} : { tests: worktree.tests })
        };
    };

    return {
        list: async (folder) => {
            const { worktrees: found, truncated } = await everyWorktree(worktrees, folder);

            return { worktrees: await tests.describeAll(found), truncated };
        },
        diff: async (path, base) => diffCheckout(path, await mergeBaseWith(path, base)),
        hooks: hooksOf,
        predict: (payload) => merge.predict(payload, AGENT_LIMITS),
        setOf: (path) => sets.holding(path),
        merge: (payload) => run(payload),
        propose: async (chatId, payload, hooks) =>
            proposals.ask({
                chatId,
                path: payload.path,
                branch: hooks.branch,
                into: hooks.into,
                target: hooks.target,
                strategy: payload.strategy,
                hooks: hooks.hooks,
                digest: hooks.digest,
                worktree: await asked(payload),
                readWorktree: () => asked(payload),
                reread: async () => (await hooksOf(payload)).digest,
                run: (digest) => run(payload, digest)
            })
    };
}

/* What a tool that starts a node in a worktree reaches the machine's worktrees through. */
export function checkoutHost(worktrees: Worktrees, sets: WorktreeSets): CheckoutHost {
    return {
        paths: (folder) => madeWorktreePaths(worktrees, folder).catch(() => []),
        branches: (folder) => nullOutsideRepository(worktrees.branches(folder)),
        repos: (folder) => worktrees.repos(folder),
        checkoutOf: (folder) => nullOutsideRepository(worktrees.checkoutOf(folder)),
        worktreeOn: async (folder, branch) => {
            const { main } = await worktrees.checkoutOf(folder);

            return (await worktrees.checkouts(main)).find((checkout) => checkout.branch === branch && checkout.path !== main)?.path ?? null;
        },
        add: (folder, want, projectId) => addWanted(worktrees, folder, want, projectId),
        claim: (folder, path, nodeId) => worktrees.claim(folder, path, nodeId),
        remove: (folder, path) => worktrees.remove(folder, path),
        addSet: (folder, want, projectId) => sets.add(folder, want, { projectId }),
        claimSet: (folder, path, nodeId) => sets.claim(folder, path, nodeId),
        removeSet: (folder, path) => sets.remove(folder, path, { force: true }),
        setOf: (path) => sets.holding(path)
    };
}

/* Null for a folder in no repository; a git that failed for another reason still throws, or its folder would read as one. */
async function nullOutsideRepository<T>(answer: Promise<T>): Promise<T | null> {
    try {
        return await answer;
    } catch (e) {
        if (e instanceof GitError && e.code === 'not-a-repo') {
            return null;
        }

        throw e;
    }
}

async function everyWorktree(worktrees: Worktrees, folder: string): Promise<ProjectWorktrees> {
    const { repos, truncated } = await worktrees.repoList(folder);

    if (repos.length === 0) {
        const listed = await worktrees.list(folder, { inspect: true });

        return { worktrees: listed.map((worktree) => ({ ...worktree, repo: basename(folder), checkout: folder, main: folder })), truncated };
    }

    const mains = new Set<string>();
    const found: RepoWorktree[] = [];

    for (const repo of repos) {
        const checkout = await worktrees.checkoutOf(repo.path).catch(() => null);

        // A worktree a person made inside the project folder is listed as a repository too, and is one of its main checkout's.
        if (checkout === null || mains.has(checkout.main)) {
            continue;
        }

        mains.add(checkout.main);
        found.push(
            ...(await worktrees.list(repo.path, { inspect: true })).map((worktree) => ({
                ...worktree,
                repo: repo.label,
                checkout: repo.path,
                main: checkout.main,
                ...(repo.outside === true ? { outside: true } : {})
            }))
        );
    }

    return { worktrees: found, truncated };
}

/*
 * The worktrees git lists that sit under the machine's worktree folder or that the daemon made, the rule a
 * save follows (`fs/write.ts`). Git takes a worktree's path from `.git/worktrees/<id>/gitdir`, a plain file in
 * the project, so a path only git names could point anywhere.
 */
async function madeWorktreePaths(worktrees: Worktrees, folder: string): Promise<string[]> {
    const [{ listed, made: registered }, root] = await Promise.all([worktrees.listedAndMade(folder), realOrNull(worktrees.root)]);
    const made = new Set(await Promise.all(registered.map(realOrNull)));
    const kept = await Promise.all(
        listed.map(async (path) => {
            const real = await realOrNull(path);

            return real !== null && ((root !== null && isWithin(root, real)) || made.has(real)) ? path : null;
        })
    );

    return kept.filter((path) => path !== null);
}

async function addWanted(worktrees: Worktrees, folder: string, want: WorktreeWant, projectId: string): Promise<WantedWorktree> {
    const options = want.base === undefined ? {} : { base: want.base };
    // A new branch starts at HEAD of the checkout it is made from, so the parent's checkout gives it the parent's branch.
    const from = want.from ?? folder;
    const origin = { madeBy: 'verb' as const, projectId, ...(want.untrusted === true ? { untrusted: true } : {}) };

    return 'branch' in want ? await worktrees.add(from, want.branch, origin, options) : await worktrees.addFresh(from, want.fresh, origin, options);
}
