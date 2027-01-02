import { designNodeChats, type ProjectFileTabView, type Worktree, type WorktreeRemoveResult, type WorktreeWork } from '@ruimte/contracts';
import i18next from 'i18next';
import { isInFolder } from '@/paths/file-path';

/* The branch the commits are counted against, in words; a worktree the register does not know was measured against the base. */
function targetOf(worktree: Worktree): string {
    return worktree.from?.branch ?? i18next.t('panels:worktree.baseBranch');
}

function joinClauses(parts: readonly string[]): string {
    if (parts.length <= 1) {
        return parts[0] ?? '';
    }
    return i18next.t('panels:worktree.work.join', { head: parts.slice(0, -1).join(', '), tail: parts[parts.length - 1] });
}

/* The clauses for what a worktree holds. Being behind is not one of them: nothing is lost by removing it. */
function heldClauses(worktree: Worktree, work: WorktreeWork): string[] {
    return [
        ...(work.changed > 0 ? [i18next.t('panels:worktree.work.changed', { count: work.changed })] : []),
        ...(work.untracked > 0 ? [i18next.t('panels:worktree.work.untracked', { count: work.untracked })] : []),
        ...(work.ahead > 0 ? [i18next.t('panels:worktree.work.ahead', { count: work.ahead, target: targetOf(worktree) })] : []),
        ...(work.operation !== undefined ? [i18next.t('panels:worktree.work.operation', { operation: work.operation })] : [])
    ];
}

/* "3 uncommitted files, 2 new files and 1 commit that main lacks", leaving out what is zero; empty for a clean worktree. */
export function workSentence(worktree: Worktree, work: WorktreeWork): string {
    return joinClauses(heldClauses(worktree, work));
}

export function hasWork(work: WorktreeWork | undefined): boolean {
    return work !== undefined && (work.changed + work.untracked + work.ahead > 0 || work.operation !== undefined);
}

/* "12 files in 5 commits, 2 not committed", for a worktree the machine measured; empty for any other. */
export function sizeSentence({ size, work }: Worktree): string {
    if (size === undefined) {
        return '';
    }

    const files = i18next.t('panels:worktree.size.files', { count: size.files });
    const loose = work === undefined ? 0 : work.changed + work.untracked;
    const done =
        work === undefined || work.ahead === 0
            ? files
            : i18next.t('panels:worktree.size.inCommits', { files, commits: i18next.t('panels:worktree.merge.commits', { count: work.ahead }) });

    return loose === 0 ? done : `${done}, ${i18next.t('panels:worktree.size.loose', { count: loose })}`;
}

interface RemoveQuestion {
    title: string;
    description: string;
    confirmLabel: string;
    /* Whether the answer has to go out with `force`, which is only when something would be lost. */
    force: boolean;
    /* A line under the description, for what the counts leave out. */
    note?: string;
}

/*
 * What removing a worktree asks. Without work it is a plain confirm; with work the numbers are the
 * question, since they are exactly what goes, and the branch goes with them.
 */
export function removeQuestion(worktree: Worktree): RemoveQuestion {
    const title = i18next.t('panels:worktree.remove.title', { branch: worktree.branch });
    const work = worktree.work;
    if (work === undefined || !hasWork(work)) {
        const clean = worktree.missing ? 'panels:worktree.remove.cleanMissing' : 'panels:worktree.remove.clean';
        return {
            title,
            description: i18next.t(clean, { target: targetOf(worktree) }),
            confirmLabel: i18next.t('common:action.remove'),
            force: false
        };
    }
    const holding = worktree.missing ? 'panels:worktree.remove.holdingMissing' : 'panels:worktree.remove.holding';
    return {
        title,
        description: i18next.t(holding, { work: workSentence(worktree, work) }),
        confirmLabel: i18next.t('panels:worktree.remove.anyway'),
        force: true,
        // The counts come from `git status`, which never sees ignored files, and `--force` takes them all the same.
        ...(worktree.missing ? {} : { note: i18next.t('panels:worktree.remove.ignoredNote') })
    };
}

export interface RemoveVerdict {
    removable: boolean;
    reason: string;
}

/*
 * Whether a worktree can go without losing anything, and why not otherwise. An agent in a turn and a lock
 * come first: neither shows in the counts, and both stop a plain remove.
 */
export function removeVerdict(worktree: Worktree, agentWorking: boolean): RemoveVerdict {
    if (agentWorking) {
        return { removable: false, reason: i18next.t('panels:worktree.verdict.agentWorking') };
    }
    if (worktree.locked === true) {
        return { removable: false, reason: i18next.t('panels:worktree.verdict.locked') };
    }
    if (worktree.work !== undefined && hasWork(worktree.work)) {
        return { removable: false, reason: i18next.t('panels:worktree.verdict.hasWork', { work: workSentence(worktree, worktree.work) }) };
    }
    if (worktree.missing === true) {
        return { removable: true, reason: i18next.t('panels:worktree.verdict.missing') };
    }
    return { removable: true, reason: i18next.t('panels:worktree.verdict.clean') };
}

/*
 * What removing several worktrees at once asks: a plain confirm when none holds work, otherwise each
 * one with work named with its numbers, since that is what goes.
 */
export function removeAllQuestion(worktrees: readonly Worktree[]): RemoveQuestion {
    if (worktrees.length === 1 && worktrees[0] !== undefined) {
        return removeQuestion(worktrees[0]);
    }
    const title = i18next.t('panels:worktree.removeAll.title', { count: worktrees.length });
    const holding = worktrees.filter((worktree) => hasWork(worktree.work));
    if (holding.length === 0) {
        return {
            title,
            description: i18next.t('panels:worktree.removeAll.clean'),
            confirmLabel: i18next.t('common:action.remove'),
            force: false
        };
    }
    const lines = holding.map((worktree) =>
        i18next.t('panels:worktree.removeAll.line', { branch: worktree.branch, work: workSentence(worktree, worktree.work!) })
    );
    return {
        title,
        description: i18next.t('panels:worktree.removeAll.holding', { lines: lines.join('. ') }),
        confirmLabel: i18next.t('panels:worktree.remove.anyway'),
        force: true,
        note: i18next.t('panels:worktree.removeAll.ignoredNote')
    };
}

/* What the toast adds under its title: that a branch stayed, or how to bring back one that held commits. */
export function removedToast(
    branch: string,
    result: { [Field in keyof WorktreeRemoveResult]?: WorktreeRemoveResult[Field] | null }
): { description: string } | null {
    if (result.branchDeleted === false) {
        return { description: i18next.t('panels:worktree.removed.branchStays', { branch }) };
    }
    if (result.branchCommit != null) {
        return { description: i18next.t('panels:worktree.removed.branchDeleted', { branch, commit: result.branchCommit.slice(0, 12) }) };
    }
    return null;
}

/* What the marks say in words, for the tooltip and the accessible name of the badges together. */
export function workBadgesLabel(worktree: Worktree, work: WorktreeWork): string {
    const behind = work.behind ?? 0;
    const lagging = behind > 0 ? [i18next.t('panels:worktree.work.behind', { count: behind, target: targetOf(worktree) })] : [];
    return joinClauses([...heldClauses(worktree, work), ...lagging]);
}

export function worktreeOfPath(worktrees: readonly Worktree[], path: string | undefined | null): Worktree | null {
    if (!path) {
        return null;
    }

    return worktrees.find((worktree) => !worktree.missing && isInFolder(path, worktree.path)) ?? null;
}

interface NodeLike {
    id: string;
    kind: string;
    title: string;
    cwd?: string;
}

/* The folder a terminal or a chat works in; for a design the folder of its chat `chatId`, its own by default. */
export function workFolderOf(node: Omit<NodeLike, 'title'> & { chats?: readonly Record<string, unknown>[] }, chatId: string = node.id): string | undefined {
    if (node.kind === 'terminal' || node.kind === 'chat' || (node.kind === 'design' && chatId === node.id)) {
        return node.cwd;
    }

    return node.kind === 'design' ? designNodeChats(node).find((chat) => chat.id === chatId)?.node.cwd : undefined;
}

/*
 * Nodes as the sessions that work in a folder: a design node as each chat it holds, its own under the
 * node's id and every later one with a folder of its own, so a later chat counts where it works.
 */
export function worktreeSessionsOf<T extends NodeLike & { chats?: readonly Record<string, unknown>[] }>(nodes: readonly T[]): T[] {
    if (!nodes.some((node) => node.kind === 'design')) {
        return [...nodes];
    }

    return nodes.flatMap((node) => {
        if (node.kind !== 'design') {
            return [node];
        }

        const later = designNodeChats(node).map((chat) => ({ ...node, id: chat.id, title: chat.name, cwd: chat.node.cwd }) as T);
        return [node, ...later].map((chat) => ({ ...chat, kind: 'chat' }) as T);
    });
}

/*
 * The nodes working in a worktree: the one it was made for while it is still in the project, and
 * every terminal or chat whose folder is inside it, since a second agent can be pointed there too.
 */
export function nodesInWorktree<T extends NodeLike>(nodes: readonly T[], worktree: Worktree): T[] {
    return nodes.filter(
        (node) =>
            node.id === worktree.nodeId ||
            ((node.kind === 'terminal' || node.kind === 'chat') && !worktree.missing && worktreeOfPath([worktree], node.cwd) !== null)
    );
}

export function nodeNames(nodes: readonly Pick<NodeLike, 'title' | 'kind'>[]): string {
    return nodes.map((node) => node.title || node.kind).join(', ');
}

/* What a worktree's diffs measure from: the branch it was made from, or the commit when that was a detached HEAD. */
export function worktreeBase(worktree: Worktree): string | undefined {
    return worktree.from?.branch ?? worktree.from?.commit;
}

/* The tab that shows everything a worktree holds over where it was made from, committed or not. */
export function worktreeDiffTab(worktree: Worktree): { path: string; view: ProjectFileTabView } {
    return diffTabSince(worktree.path, worktreeBase(worktree));
}

/* The same tab for a worktree known only by its folder and the branch or commit it was made from. */
export function diffTabSince(path: string, base: string | undefined): { path: string; view: ProjectFileTabView } {
    return { path, view: { kind: 'diff', cwd: path, scope: 'base', staged: false, ...(base === undefined ? {} : { base }) } };
}

/*
 * The worktrees nodes that are going work in, leaving out every one a node that stays works in too:
 * removing that one would pull the folder out from under it.
 */
export function worktreesLeftBy<T extends NodeLike>(worktrees: readonly Worktree[], going: readonly T[], staying: readonly T[]): Worktree[] {
    return worktrees.filter((worktree) => !worktree.missing && nodesInWorktree(going, worktree).length > 0 && nodesInWorktree(staying, worktree).length === 0);
}

/* What the delete question says about one worktree a going node leaves behind. */
export function leftBehindLine(worktree: Worktree): string {
    return hasWork(worktree.work)
        ? i18next.t('panels:worktree.leftBehind.holding', { branch: worktree.branch, work: workSentence(worktree, worktree.work!) })
        : i18next.t('panels:worktree.leftBehind.clean', { branch: worktree.branch });
}
