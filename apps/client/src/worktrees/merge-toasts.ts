import { messageOf } from '@adecore/ui';
import type { WorktreeMergeResult } from '@ruimte/contracts';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { cancelGitRunAction } from '@/action-port/person-actions';
import { useToasts } from '@/state/toasts';
import type { Transport } from '@/transport-api/transport';
import { orNull } from '@/transport-api/transport';
import { nextActionId, phaseLabel } from '@/worktree-rules/git-actions';
import { conflictsDialog } from '@/worktrees/dialogs';
import { mergedDescription, notMergedAfter, runMerges, targetCheckout, type MergeOutcome, type MergeRun } from '@/worktrees/worktree-merge';

/*
 * Runs the merges with a toast each that follows the daemon's progress. A conflict gets a button to the
 * conflicts overlay, and of the refusals only the two with a known way out get one: merge into the branch
 * the project folder is on, or stash their own change and try again.
 */
export async function mergeWithToasts(transport: Transport, folder: string, runs: readonly MergeRun[], done: () => void): Promise<void> {
    const toasts = new Map<string, string>();
    const off = transport.on('git.progress', (payload) => {
        const toastId = toasts.get(payload.actionId);
        if (toastId !== undefined && payload.phase !== 'done' && payload.phase !== 'failed') {
            useToasts.getState().update(toastId, { title: phaseLabel(payload.phase), ...(payload.line === '' ? {} : { description: payload.line }) });
        }
    });
    const retry = (run: MergeRun, patch: Partial<MergeRun['payload']>): void => {
        void mergeWithToasts(transport, folder, [{ ...run, payload: { ...run.payload, ...patch } }], done);
    };
    try {
        await runMerges(
            (run, actionId) => (run.repo === undefined ? mergeAsPerson(run, actionId) : mergeMember(transport, run, actionId)),
            runs,
            nextActionId,
            (run, actionId) => {
                toasts.set(
                    actionId,
                    useToasts.getState().show({
                        title:
                            run.repo === undefined
                                ? i18next.t('shell:merge.merging', { branch: run.worktree.branch })
                                : i18next.t('shell:merge.mergingIn', { branch: run.worktree.branch, repo: run.repo }),
                        kind: 'progress',
                        action: {
                            label: i18next.t('common:action.cancel'),
                            run: () => cancelGitRunAction(actionId)
                        }
                    })
                );
            },
            async (outcome, actionId) => {
                const id = toasts.get(actionId);
                const run = runs.find((entry) => entry.worktree.path === outcome.worktree.path);
                const rest = outcome.kind === 'merged' ? '' : restLine(runs, run, outcome.worktree.path);
                // A repository of a set has its own checkout, so its target is read there and not in the project folder.
                const target = run?.payload.repo ?? folder;
                const folderBranch = outcome.kind === 'refused' && outcome.code === 'target-not-checked-out' ? await branchOf(transport, target) : null;
                useToasts.getState().show({ ...(id === undefined ? {} : { id }), ...toastOf(transport, target, folderBranch, outcome, run, retry, rest) });
            }
        );
    } finally {
        off();
        done();
    }
}

/* What a toast adds about the runs a stop left alone: how many, or for a set the repositories by name. */
function restLine(runs: readonly MergeRun[], run: MergeRun | undefined, path: string): string {
    const after = notMergedAfter(runs, path);

    if (after.length === 0) {
        return '';
    }

    return run?.repo === undefined
        ? ` ${i18next.t('shell:merge.othersStay', { count: after.length })}`
        : ` ${i18next.t('shell:merge.notMerged', { repos: after.join(', ') })}`;
}

/* The branch the project folder is on; null when it sits on a detached HEAD or cannot be read. */
async function branchOf(transport: Transport, folder: string): Promise<string | null> {
    const status = await orNull('git.status', transport.request('git.status', { cwd: folder }));
    return status?.branch ?? null;
}

function toastOf(
    transport: Transport,
    folder: string,
    folderBranch: string | null,
    outcome: MergeOutcome,
    run: MergeRun | undefined,
    retry: (run: MergeRun, patch: Partial<MergeRun['payload']>) => void,
    rest: string
): Parameters<ReturnType<typeof useToasts.getState>['show']>[0] {
    if (outcome.kind === 'merged') {
        const description = mergedDescription(outcome.result);
        return { title: outcome.result.summary, kind: 'success', ...(description === undefined ? {} : { description }) };
    }
    if (outcome.kind === 'conflict') {
        const cwd = outcome.result.cwd ?? folder;
        return {
            title: outcome.result.summary,
            description:
                (outcome.result.conflicts?.length ?? 0) > 0
                    ? i18next.t('shell:merge.resolveThese', { files: outcome.result.conflicts?.join(', '), rest })
                    : i18next.t('shell:merge.resolve', { rest }),
            kind: 'error',
            output: outcome.result.output,
            /* The overlay is where a conflict is worked through, and taking the whole merge back is
               one of the things it offers, so this is the only button the toast needs. */
            action: {
                label: i18next.t('shell:merge.resolveAction'),
                run: () => conflictsDialog.set({ cwd })
            }
        };
    }
    const title =
        run?.repo === undefined
            ? i18next.t('shell:merge.mergingFailed', { branch: outcome.worktree.branch })
            : i18next.t('shell:merge.mergingFailedIn', { branch: outcome.worktree.branch, repo: run.repo });
    const base = { title, description: `${outcome.message.split('\n')[0]}${rest}`, kind: 'error' as const, output: outcome.message };
    if (run === undefined) {
        return base;
    }
    if (outcome.code === 'target-not-checked-out') {
        const branch = folderBranch;
        return branch === null ? base : { ...base, action: { label: i18next.t('shell:merge.mergeInto', { branch }), run: () => retry(run, { into: branch }) } };
    }
    if (outcome.code === 'merge-would-overwrite') {
        return {
            ...base,
            action: {
                label: i18next.t('shell:merge.stashAndRetry'),
                run: () =>
                    void stashTarget(transport, folder, run)
                        .then(() => retry(run, {}))
                        .catch((error: unknown) =>
                            useToasts.getState().show({
                                title: i18next.t('shell:merge.stashFailed'),
                                description: error instanceof Error ? error.message : undefined,
                                kind: 'error'
                            })
                        )
            }
        };
    }
    return base;
}

async function stashTarget(transport: Transport, folder: string, { worktree, payload }: MergeRun): Promise<void> {
    const [status, list] = await Promise.all([transport.request('git.status', { cwd: folder }), transport.request('git.worktree-list', { repo: folder })]);
    // A member of a set carries no `from`, but the list of its own repository does.
    const from = worktree.from ?? list.worktrees.find((entry) => entry.path === worktree.path)?.from;
    // A worktree made by hand has none at all, and the machine merges that one into the local branch of the base.
    const into = payload.into ?? from?.branch ?? status.base?.replace(/^origin\//, '');
    const cwd = targetCheckout(folder, status.branch, list.worktrees, into);

    if (cwd === null) {
        throw new Error(i18next.t('shell:merge.notCheckedOut', { branch: into ?? i18next.t('shell:merge.targetBranch') }));
    }

    await perform('git.stash', { repository: cwd, message: `Before merging ${worktree.branch}`, run: nextActionId() });
}

/* A repository of a set is no worktree of the project's own repository, which is all `worktree.merge` finds by branch. */
function mergeMember(transport: Transport, { payload }: MergeRun, actionId: string): Promise<WorktreeMergeResult> {
    return transport.request('git.worktree-merge', { ...payload, actionId });
}

async function mergeAsPerson({ worktree, payload }: MergeRun, actionId: string): Promise<WorktreeMergeResult> {
    const merged = await perform('worktree.merge', {
        branch: worktree.branch,
        strategy: payload.strategy,
        message: payload.subject?.trim() || null,
        body: payload.body ?? null,
        commitFirst: payload.commitFirst ?? false,
        remove: payload.remove ?? false,
        stopAgent: payload.stopAgent ?? false,
        into: payload.into ?? null,
        run: actionId
    });
    const { output, cwd, conflicts, removed, branchDeleted, kept } = merged;
    return {
        actionId,
        summary: merged.summary,
        output: output ?? '',
        ...(merged.into === null ? {} : { into: merged.into }),
        ...(cwd === undefined ? {} : { cwd }),
        ...(conflicts === undefined ? {} : { conflicts }),
        ...(removed === undefined ? {} : { removed }),
        ...(branchDeleted === undefined ? {} : { branchDeleted }),
        ...(kept === undefined ? {} : { kept })
    };
}

/* The toast of a removal that failed, for one worktree and for a set of them. */
export function showRemoveFailure(error: unknown): void {
    const message = messageOf(error, i18next.t('shell:removeWorktree.didNotWork'));

    useToasts.getState().show({ title: i18next.t('shell:removeWorktree.failed'), description: message, kind: 'error', output: message });
}
