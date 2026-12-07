import { isWithin } from '@adecore/utils/path';
import type { GitDiffResult, Worktree, WorktreeMergePayload, WorktreeMergeResult } from '@ruimte/contracts';
import { realOrNull } from '../disk/real-path.ts';
import { diffCheckout } from './diff.ts';
import type { MergeProposalAnswer, MergeProposals } from './merge-proposals.ts';
import { mergeBaseWith } from './status.ts';
import type { PlannedHooks, WorktreeMerge } from './worktree-merge.ts';
import type { Worktrees } from './worktrees.ts';

let merges = 0;

/* A worktree a tool asks for: a new branch named after a title, or the branch it was given. */
export type WorktreeWant = ({ fresh: string } | { branch: string }) & { base?: string };

/* The repository a project folder is in, as far as a node that starts in it goes. */
export interface CheckoutHost {
    /* The worktrees of the repository the folder is in; empty when it is not in one. */
    paths(folder: string): Promise<string[]>;
    /* The local branches of the repository the folder is in; null when it is in none. */
    branches(folder: string): Promise<string[] | null>;
    /*
     * A worktree under the machine's worktrees folder, made from HEAD when the branch is new. `fresh`
     * is always a new one, on the first free branch after that name; `branch` takes that branch and
     * may answer a worktree it already has, unless that one was made for another node.
     */
    add(folder: string, want: WorktreeWant, projectId: string): Promise<{ worktree: Worktree; created: boolean }>;
    /* Writes the node a worktree was made for into the register, once the node exists. */
    claim(folder: string, path: string, nodeId: string): Promise<void>;
    /* Takes back a worktree this call made, when the write it was made for is refused. */
    remove(folder: string, path: string): Promise<unknown>;
}

/* A merge as an agent asks for it. */
export type AgentMerge = Omit<WorktreeMergePayload, 'actionId' | 'stopAgent' | 'commitFirst' | 'into' | 'remove'>;

export interface WorktreeHost {
    list(folder: string): Promise<Worktree[]>;
    /* Everything a worktree holds over where it was made from, uncommitted and untracked files included. */
    diff(path: string, base: string | undefined): Promise<GitDiffResult>;
    /* The hooks of the repository this merge would run, refused where the merge would refuse before it starts. */
    hooks(payload: AgentMerge): Promise<PlannedHooks>;
    /*
     * Merges a worktree under the limits an agent is held to: its loose work committed first, only
     * into a clean checkout, a conflict taken back and refused, no agent stopped and nothing removed.
     */
    merge(payload: AgentMerge): Promise<WorktreeMergeResult>;
    /* Holds a merge whose hooks the agent may not run on its own for a person's answer on a card in its chat. */
    propose(chatId: string, payload: AgentMerge, hooks: PlannedHooks): MergeProposalAnswer;
}

const AGENT_LIMITS = { cleanTarget: true, abortOnConflict: true } as const;

/* What the `worktree` tool reaches git through: the same register, diff and merge a person's panel uses. */
export function worktreeHost(worktrees: Worktrees, merge: WorktreeMerge, proposals: MergeProposals): WorktreeHost {
    const run = (payload: AgentMerge, hooks?: string): Promise<WorktreeMergeResult> =>
        merge.merge({ ...payload, actionId: `tool-merge-${++merges}`, commitFirst: true }, () => undefined, {
            ...AGENT_LIMITS,
            ...(hooks === undefined ? {} : { hooks })
        });
    const hooksOf = (payload: AgentMerge): Promise<PlannedHooks> => merge.hooks({ ...payload, commitFirst: true }, AGENT_LIMITS);

    return {
        list: (folder) => worktrees.list(folder, { inspect: true }),
        diff: async (path, base) => diffCheckout(path, await mergeBaseWith(path, base)),
        hooks: hooksOf,
        merge: (payload) => run(payload),
        propose: (chatId, payload, hooks) =>
            proposals.ask({
                chatId,
                path: payload.path,
                branch: hooks.branch,
                into: hooks.into,
                target: hooks.target,
                strategy: payload.strategy,
                hooks: hooks.hooks,
                digest: hooks.digest,
                reread: async () => (await hooksOf(payload)).digest,
                run: (digest) => run(payload, digest)
            })
    };
}

/* What a tool that starts a node in a worktree reaches the machine's worktrees through. */
export function checkoutHost(worktrees: Worktrees): CheckoutHost {
    return {
        paths: (folder) => madeWorktreePaths(worktrees, folder).catch(() => []),
        branches: (folder) => worktrees.branches(folder).catch(() => null),
        add: (folder, want, projectId) => addWanted(worktrees, folder, want, projectId),
        claim: (folder, path, nodeId) => worktrees.claim(folder, path, nodeId),
        remove: (folder, path) => worktrees.remove(folder, path)
    };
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

async function addWanted(worktrees: Worktrees, folder: string, want: WorktreeWant, projectId: string): Promise<{ worktree: Worktree; created: boolean }> {
    const options = want.base === undefined ? {} : { base: want.base };
    return 'branch' in want
        ? await worktrees.add(folder, want.branch, { madeBy: 'verb', projectId }, options)
        : { worktree: await worktrees.addFresh(folder, want.fresh, { madeBy: 'verb', projectId }, options), created: true };
}
