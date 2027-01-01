import { branchRefusal, defaultProvider, readChatPreferences, startingSelection, useNewAccountChoice } from '@adecore/agents-react/chat';
import type { AccountEntry } from '@adecore/agents-react/providers';
import { useProviders } from '@adecore/agents-react/state';
import { messageOf } from '@adecore/ui';
import type { AgentKind, GitRefsResult, ModelSelection, ProjectAccounts, UncopiedFile, Worktree } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { perform } from '@/action-port/perform';
import { useProjectRepos } from '@/controllers/git-repos';
import { availableAgents, startingAgent } from '@/state/agent-availability';
import { fireAndForget, TransportError } from '@/transport-api/transport';
import { useTransport } from '@/workspace/context';
import { proposedBranch } from '@/worktrees/new-worktree-chat';

/* The commit the base names, or why there is none: a null failure when nothing here has that name. Null while it is looked up. */
type BaseCommit = { ref: string; commit: string; subject: string } | { failure: string | null } | null;

/* The linked worktree that has a branch out, which a start reuses; a worktree gone from disk is no place to start. */
export function reusableWorktree<Listed extends Pick<Worktree, 'branch' | 'missing'>>(worktrees: readonly Listed[], branch: string): Listed | null {
    return worktrees.find((worktree) => worktree.missing !== true && worktree.branch !== '(detached)' && worktree.branch === branch) ?? null;
}

/*
 * Makes the worktree a start describes: its branch from the base, or a reused branch as it stands. Answers the ignored
 * files of the project that did not arrive in a new one too. A null `port` leaves the port to the machine.
 */
export async function createStartWorktree(start: WorktreeStart, port: number | null): Promise<{ worktree: Worktree; uncopied: UncopiedFile[] }> {
    const { worktree, uncopied = [] } = await perform('worktree.create', {
        branch: start.branch.trim(),
        ...(start.reuses ? {} : { base: start.base.trim(), ...(port === null ? {} : { port }) })
    });
    return { worktree, uncopied };
}

/* The accounts of the CLI a start may run on; `picked` is null until a person picks one, which leaves it to the project and their order. */
export interface WorktreeStartAccounts {
    picked: string | null;
    offered: readonly AccountEntry[];
    providerName: string;
    nameOf(entry: AccountEntry): string;
}

export interface WorktreeStart {
    refs: GitRefsResult | null;
    /* Why the branches could not be read (not a git repository, no machine); null while it works or when it did. */
    refsFailure: string | null;
    branch: string;
    setBranch(branch: string): void;
    base: string;
    setBase(base: string): void;
    branchProblem: string | null;
    /* The branch already has a worktree: the start opens it, and a base does not apply. */
    reuses: boolean;
    /* The port of the worktree it reuses; null for a new one, or one without. */
    reusedPort: number | null;
    /* The folder is no repository itself but holds several, each of which starts from the branch it is on. */
    several: boolean;
    commit: BaseCommit;
    baseKnown: boolean;
    provider: AgentKind | null;
    selection: ModelSelection | null;
    /* An account belongs to one CLI, so another CLI drops the one picked. */
    pickProvider(provider: AgentKind, selection: ModelSelection): void;
    /* Null while there is nothing to choose: fewer than two accounts that are on. */
    accounts: WorktreeStartAccounts | null;
    pickAccount(account: string | null): void;
    ready: boolean;
}

/*
 * The branch, base and model a chat in a new worktree starts with, the branch a short made-up name that no
 * branch has. `rule` is what the project it starts in says of accounts.
 */
export function useWorktreeStart(folder: string | null, rule: ProjectAccounts | null = null): WorktreeStart | null {
    const transport = useTransport();
    const providers = useProviders((s) => s.providers);
    const pickable = availableAgents(providers, 'chat');
    const [refs, setRefs] = useState<GitRefsResult | null>(null);
    const [refsFailure, setRefsFailure] = useState<string | null>(null);
    const [typedBranch, setBranch] = useState<string | null>(null);
    const [typedBase, setBase] = useState<string | null>(null);
    const [worktrees, setWorktrees] = useState<readonly Worktree[]>([]);
    const [commit, setCommit] = useState<BaseCommit>(null);
    const [pick, setPick] = useState<{ provider: AgentKind; selection: ModelSelection } | null>(null);
    const [pickedAccount, setPickedAccount] = useState<string | null>(null);
    const { repos } = useProjectRepos(folder);
    const several = repos.length > 0 && !repos.some((repo) => repo.path === folder);

    const locals = (refs?.refs ?? []).filter((ref) => ref.kind === 'local').map((ref) => ref.name);
    const [generated, setGenerated] = useState<string | null>(null);
    if (generated === null && refs !== null) {
        setGenerated(proposedBranch(locals));
    }
    const branch = typedBranch ?? generated ?? '';
    const base = typedBase ?? refs?.current ?? '';
    const baseName = base.trim();
    const preferences = readChatPreferences();
    const provider = pick?.provider ?? startingAgent(pickable, defaultProvider(preferences));
    const info = pickable.find((entry) => entry.kind === provider);
    const selection = pick?.selection ?? (info ? startingSelection(preferences, info) : null);
    const choice = useNewAccountChoice(provider, rule);
    const accounts =
        choice.status === 'ready' && choice.offered.length > 1
            ? {
                  // One that was turned off or removed while the dialog is open is no pick any more.
                  picked: choice.offered.some((entry) => entry.id === pickedAccount) ? pickedAccount : null,
                  offered: choice.offered,
                  providerName: choice.providerName,
                  nameOf: choice.nameOf
              }
            : null;
    const reused = reusableWorktree(worktrees, branch.trim());
    const reuses = reused !== null;
    const branchProblem = refs === null || reuses ? null : branchRefusal(branch, locals);
    const baseKnown = commit !== null && 'ref' in commit && commit.ref === baseName;

    useEffect(() => {
        if (folder === null) {
            return;
        }
        let current = true;
        transport
            .request('git.refs', { cwd: folder })
            .then((answer) => {
                if (current) {
                    setRefs(answer);
                    setRefsFailure(null);
                }
            })
            .catch((e: unknown) => {
                if (current) {
                    setRefsFailure(messageOf(e));
                }
            });
        return () => {
            current = false;
        };
    }, [transport, folder]);

    useEffect(() => {
        if (folder === null) {
            return;
        }
        let current = true;
        void fireAndForget(
            'git.worktree-list',
            transport.request('git.worktree-list', { repo: folder }).then((answer) => {
                if (current) {
                    setWorktrees(answer.worktrees);
                }
            })
        );
        return () => {
            current = false;
        };
    }, [transport, folder]);

    useEffect(() => {
        if (folder === null || baseName === '') {
            return;
        }
        let current = true;
        const timer = setTimeout(() => {
            transport
                .request('git.ref-commit', { cwd: folder, ref: baseName })
                .then((answer) => {
                    if (current) {
                        setCommit({ ref: baseName, ...answer });
                    }
                })
                .catch((e: unknown) => {
                    if (current) {
                        setCommit({ failure: e instanceof TransportError && e.code === 'ref-not-found' ? null : messageOf(e) });
                    }
                });
        }, 200);
        return () => {
            current = false;
            clearTimeout(timer);
        };
    }, [transport, folder, baseName]);

    if (folder === null) {
        return null;
    }
    return {
        refs,
        refsFailure,
        branch,
        setBranch,
        base,
        setBase,
        branchProblem,
        reuses,
        reusedPort: reused?.port ?? null,
        several,
        commit,
        baseKnown,
        provider,
        selection,
        pickProvider: (next, chosen) => {
            setPick({ provider: next, selection: chosen });

            if (next !== provider) {
                setPickedAccount(null);
            }
        },
        accounts,
        pickAccount: setPickedAccount,
        // Only an agent makes a worktree of every repository at once, so a person's start here waits for that.
        ready: !several && branchProblem === null && branch.trim() !== '' && (reuses || baseKnown) && provider !== null
    };
}
