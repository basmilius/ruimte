import { useChats } from '@adecore/agents-react/state';
import { PromptDialog } from '@adecore/ui';
import { ActionRefusal } from '@ruimte/actions';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { perform } from '@/action-port/perform';
import { useProjectNodes } from '@/controllers/worktrees';
import { worktreeLists } from '@/controllers/worktrees';
import { nodeWorking } from '@/state/agent-work';
import { useEndpointId } from '@/state/current-endpoint';
import { useSessions } from '@/state/sessions';
import { useToasts } from '@/state/toasts';
import { nodesInWorktree, removeAllQuestion, removedToast, worktreeSessionsOf } from '@/worktree-rules/worktree-rows';
import { worktreeMergeDialog, worktreeRemovalDialog } from '@/worktrees/dialogs';
import { showRemoveFailure } from '@/worktrees/merge-toasts';
import { useWorktreeReading } from '@/worktrees/worktree-inspection';
import { StoppingNote } from '@/worktrees/WorktreeDialogParts';

/*
 * The question before worktrees go. It counts the work again when it opens, and sends `force` only when
 * the numbers it showed said something would be lost: the daemon refuses anything else with work in it,
 * so a count that grew in between comes back as a new question.
 */
export function RemoveWorktreeDialog() {
    const { t } = useTranslation(['shell', 'common']);
    const removal = worktreeRemovalDialog.useRequest();
    const endpointId = useEndpointId();
    // Per chat of a design, so the one working in a worktree is the one stopped.
    const nodes = worktreeSessionsOf(useProjectNodes());
    const sessions = useSessions((s) => s.byKey);
    const chats = useChats((s) => s.statusByKey);
    const [busy, setBusy] = useState(false);
    // Goes up to count again after a refusal, with the dialog still open on the same worktrees.
    const [attempt, setAttempt] = useState(0);
    // Set once the machine said an agent is still working there, so the next confirm stops it first.
    const [agentWorking, setAgentWorking] = useState(false);
    const shown = useWorktreeReading(removal, attempt);

    const close = (): void => {
        setAgentWorking(false);
        worktreeRemovalDialog.set(null);
    };

    const failure =
        shown === null
            ? null
            : shown.error !== null
              ? (shown.error.message ?? t('removeWorktree.unreadable'))
              : shown.worktrees.length === 0
                ? t('removeWorktree.alreadyGone')
                : null;
    const question = shown !== null && shown.worktrees.length > 0 ? removeAllQuestion(shown.worktrees) : null;
    const working = (shown?.worktrees ?? [])
        .flatMap((worktree) => nodesInWorktree(nodes, worktree))
        .filter((node) => nodeWorking(node, sessions, chats, endpointId));
    const stopping = agentWorking || working.length > 0;
    const mergeable = shown?.worktrees.filter((worktree) => !worktree.missing) ?? [];

    const confirm = async (): Promise<void> => {
        if (removal === null || shown === null || question === null) {
            return;
        }
        setBusy(true);
        try {
            // One after the other, stopping at a refusal that asks the person again so what follows it stays as it was.
            for (const worktree of shown.worktrees) {
                const result = await perform('worktree.remove', {
                    path: worktree.path,
                    branch: worktree.branch,
                    force: question.force,
                    stopAgent: stopping
                }).catch((error: unknown) => {
                    // Its folder is the person's to deal with, which says nothing about the others.
                    if (error instanceof ActionRefusal && error.code === 'worktree-refused') {
                        showRemoveFailure(error);

                        return null;
                    }

                    throw error;
                });

                if (result === null) {
                    continue;
                }

                useToasts.getState().show({
                    title: t('removeWorktree.removed', { branch: worktree.branch }),
                    ...(removedToast(worktree.branch, result) ?? {}),
                    kind: 'success'
                });
            }
            close();
        } catch (error: unknown) {
            if (error instanceof ActionRefusal && (error.code === 'agent-working' || error.code === 'worktree-has-work')) {
                if (error.code === 'agent-working') {
                    setAgentWorking(true);
                }

                // The worktrees before the refused one are gone by now, so the list is read again.
                setAttempt((count) => count + 1);
                return;
            }

            close();
            showRemoveFailure(error);
        } finally {
            setBusy(false);
            worktreeLists.reload(endpointId, removal.folder);
        }
    };

    return (
        <PromptDialog
            open={removal !== null}
            title={question?.title ?? t('removeWorktree.title')}
            description={
                shown === null ? (
                    t('removeWorktree.counting')
                ) : failure !== null ? (
                    failure
                ) : (
                    <>
                        {question?.description}
                        {question?.note !== undefined && <span className="mt-1 block">{question.note}</span>}
                        {stopping && <StoppingNote working={working} />}
                    </>
                )
            }
            confirmLabel={stopping ? t('removeWorktree.stopAndRemove') : (question?.confirmLabel ?? t('common:action.remove'))}
            danger
            busy={busy || question === null}
            secondary={
                removal !== null && question?.force === true && mergeable.length > 0
                    ? {
                          label: t('removeWorktree.mergeFirst'),
                          onClick: () => {
                              close();
                              worktreeMergeDialog.set({ folder: removal.folder, paths: mergeable.map((worktree) => worktree.path), remove: true });
                          }
                      }
                    : undefined
            }
            onConfirm={() => void confirm()}
            onOpenChange={close}
        />
    );
}
