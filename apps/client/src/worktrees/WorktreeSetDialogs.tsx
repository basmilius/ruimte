import { Button, Checkbox, Dialog, Field, PromptDialog, messageOf } from '@adecore/ui';
import type { WorktreeSet } from '@ruimte/contracts';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chatOfWorktree } from '@/chat-offer/chat-chooser';
import { worktreeLists } from '@/controllers/worktrees';
import { nodeWorking } from '@/state/agent-work';
import { useEndpointId } from '@/state/current-endpoint';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { WorktreeTestsLine } from '@/surface/WorktreeTests';
import { TransportError, type Transport } from '@/transport-api/transport';
import { useTransport } from '@/workspace/context';
import { nodeNames, nodesInWorktree } from '@/worktree-rules/worktree-rows';
import { memberWorktree, setAsWorktree, setWorkSentence } from '@/worktree-rules/worktree-sets';
import { worktreeSetMergeDialog, worktreeSetRemovalDialog, type WorktreeSetRequest } from '@/worktrees/dialogs';
import { mergeWithToasts, showRemoveFailure } from '@/worktrees/merge-toasts';
import { useWorktreeAgents } from '@/worktrees/worktree-agents';
import { defaultSubject, hasLooseWork, mergeContents, type MergeRun } from '@/worktrees/worktree-merge';
import { CommitFirstRow, MergeConfirm, MergeStrategyField, StoppingNote, WorkedByLine } from '@/worktrees/WorktreeDialogParts';

type Reading = { request: WorktreeSetRequest; attempt: number; set: WorktreeSet | null; error: string | null };

/* The set a request names with every member's work counted now, and with `loose` the files beside them; null once the machine no longer lists it. */
async function readSet(transport: Transport, request: WorktreeSetRequest, loose: boolean): Promise<WorktreeSet | null> {
    const answer = await transport.request('git.worktreeSets', { folder: request.folder, ...(loose ? { loose: true } : {}) });

    return answer.sets.find((set) => set.path === request.path) ?? null;
}

/* Reads the set again whenever the request, `attempt` or a worktree changes, and keeps only the answer to the request on screen. */
function useSetReading(request: WorktreeSetRequest | null, { attempt = 0, loose = false } = {}): Reading | null {
    const transport = useTransport();
    const [reading, setReading] = useState<Reading | null>(null);

    useEffect(() => {
        if (request === null) {
            return;
        }

        // Goes up with every ask and at the end, so only the answer to the last one lands.
        let asked = 0;

        const read = (): void => {
            const ask = ++asked;

            readSet(transport, request, loose)
                .then((set) => {
                    if (ask === asked) {
                        setReading({ request, attempt, set, error: null });
                    }
                })
                .catch((error: unknown) => {
                    if (ask === asked) {
                        setReading({ request, attempt, set: null, error: messageOf(error) });
                    }
                });
        };

        read();
        // The tests in a worktree may end while a person reads the question.
        const offChanged = transport.on('git.worktrees', read);

        return () => {
            asked++;
            offChanged();
        };
    }, [transport, request, attempt, loose]);

    return reading !== null && reading.request === request && reading.attempt === attempt ? reading : null;
}

/*
 * Merges a worktree set, one repository after the other in the order of its list. A person leaves a
 * repository out with its box; the merge stops at the first conflict or refusal and names the rest.
 */
export function MergeWorktreeSetDialog() {
    const { t } = useTranslation(['shell', 'common']);
    const request = worktreeSetMergeDialog.useRequest();
    const endpointId = useEndpointId();
    const transport = useTransport();
    const strategy = useSettings((s) => s.worktreeMergeStrategy);
    const { nodes, sessions, chats } = useWorktreeAgents(request !== null);
    const shown = useSetReading(request);
    const [draft, setDraft] = useState<{ request: WorktreeSetRequest | null; left: readonly string[]; commitFirst: boolean }>({
        request: null,
        left: [],
        commitFirst: true
    });

    // A new question starts from its own defaults in the render that shows it.
    if (draft.request !== request) {
        setDraft({ request, left: [], commitFirst: true });
    }

    const set = shown?.set ?? null;
    const members = set?.members.filter((member) => member.missing !== true) ?? [];
    const picked = members.filter((member) => !draft.left.includes(member.path));
    const worktrees = set === null ? [] : picked.map((member) => memberWorktree(set, member));
    const failure = shown === null ? null : (shown.error ?? (members.length === 0 ? t('merge.nothingLeft') : null));
    const inSet = set === null ? [] : nodesInWorktree(nodes, setAsWorktree(set));
    const working = inSet.filter((node) => nodeWorking(node, sessions, chats, endpointId));
    const stops = working.length === 0 ? null : t('merge.working', { count: working.length, names: nodeNames(working), ended: '' });
    const chat =
        set === null
            ? null
            : chatOfWorktree(
                  nodes.filter((node) => node.kind === 'chat'),
                  setAsWorktree(set)
              );
    const loose = worktrees.some(hasLooseWork);
    const blocked = shown === null || failure !== null || picked.length === 0 || (loose && !draft.commitFirst);

    const close = (): void => {
        worktreeSetMergeDialog.set(null);
    };

    const toggle = (path: string, on: boolean): void => {
        setDraft({ ...draft, left: on ? draft.left.filter((entry) => entry !== path) : [...draft.left, path] });
    };

    const confirm = (): void => {
        if (request === null || set === null || blocked) {
            return;
        }

        const subject = defaultSubject(inSet[0]?.title ?? null, set.branch);
        const runs: MergeRun[] = picked.map((member) => {
            const worktree = memberWorktree(set, member);

            return {
                worktree,
                repo: member.label,
                set: setAsWorktree(set),
                payload: {
                    repo: member.main,
                    path: member.path,
                    strategy,
                    subject,
                    ...(hasLooseWork(worktree) && draft.commitFirst ? { commitFirst: true } : {}),
                    ...(working.length > 0 ? { stopAgent: true } : {})
                }
            };
        });

        close();
        void mergeWithToasts(transport, request.folder, runs, () => worktreeLists.reload(endpointId, request.folder));
    };

    return (
        <Dialog.Root open={request !== null} onOpenChange={(next) => !next && close()}>
            <Dialog.Popup size="sm">
                <Dialog.Title className="break-all">{set === null ? t('merge.title') : t('merge.setTitle', { branch: set.branch })}</Dialog.Title>
                <Dialog.Text className="mt-1">
                    {shown === null ? t('removeWorktree.counting') : (failure ?? t('merge.holds', { contents: mergeContents(worktrees) }))}
                </Dialog.Text>
                {failure === null && <WorkedByLine stops={stops} chat={chat} onOpen={close} />}
                {set !== null && failure === null && (
                    <>
                        <Field group label={t('merge.setRepositories')} hint={t('merge.setOrder')} className="mt-4">
                            <ul className="flex flex-col">
                                {members.map((member) => {
                                    const on = !draft.left.includes(member.path);

                                    return (
                                        <li key={member.path}>
                                            <label className="flex items-center gap-2 py-1 text-sm">
                                                <Checkbox checked={on} label={member.label} onCheckedChange={(next) => toggle(member.path, next)} />
                                                <span className="min-w-0 grow truncate text-text">{member.label}</span>
                                                <span className="shrink-0 text-xs text-text-muted">{mergeContents([memberWorktree(set, member)])}</span>
                                            </label>
                                            {member.tests !== undefined && <WorktreeTestsLine tests={member.tests} detailed className="pb-1 pl-6" />}
                                        </li>
                                    );
                                })}
                            </ul>
                        </Field>
                        {loose && <CommitFirstRow checked={draft.commitFirst} onChange={(commitFirst) => setDraft({ ...draft, commitFirst })} />}
                        <MergeStrategyField />
                    </>
                )}
                <Dialog.Footer>
                    <Button onClick={close}>{t('common:action.cancel')}</Button>
                    <MergeConfirm worktrees={worktrees} stops={working.length > 0} disabled={blocked} onClick={confirm} />
                </Dialog.Footer>
            </Dialog.Popup>
        </Dialog.Root>
    );
}

/*
 * Removes a worktree set whole: every repository's worktree and the set's folder. It counts the work when
 * it opens and sends `force` only when what it showed would be lost; work that appeared since comes back
 * as a new question.
 */
export function RemoveWorktreeSetDialog() {
    const { t } = useTranslation(['shell', 'common']);
    const request = worktreeSetRemovalDialog.useRequest();
    const endpointId = useEndpointId();
    const transport = useTransport();
    const { nodes, sessions, chats } = useWorktreeAgents(request !== null);
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);
    const [agentWorking, setAgentWorking] = useState(false);
    const shown = useSetReading(request, { attempt, loose: true });

    const set = shown?.set ?? null;
    const failure = shown === null ? null : (shown.error ?? (set === null ? t('removeWorktree.alreadyGone') : null));
    const work = set === null ? '' : setWorkSentence(set);
    const force = work !== '';
    const working = set === null ? [] : nodesInWorktree(nodes, setAsWorktree(set)).filter((node) => nodeWorking(node, sessions, chats, endpointId));
    const stopping = agentWorking || working.length > 0;

    const close = (): void => {
        setAgentWorking(false);
        worktreeSetRemovalDialog.set(null);
    };

    const confirm = async (): Promise<void> => {
        if (request === null || set === null) {
            return;
        }

        setBusy(true);

        try {
            // `force` counts for the whole set, so work the question did not name has to show before it goes out. An agent
            // the person chose to stop may still be writing, and its work would ask again on every confirm.
            if (force && !stopping) {
                const now = await readSet(transport, request, true);

                if (now === null || setWorkSentence(now) !== work) {
                    setAttempt((count) => count + 1);
                    return;
                }
            }

            await transport.request('git.worktreeSetRemove', {
                folder: request.folder,
                path: request.path,
                ...(force ? { force: true } : {}),
                ...(stopping ? { stopAgent: true } : {})
            });
            useToasts.getState().show({ title: t('removeWorktree.removed', { branch: set.branch }), kind: 'success' });
            close();
        } catch (error: unknown) {
            if (error instanceof TransportError && error.code === 'agent-working') {
                setAgentWorking(true);
                return;
            }

            if (error instanceof TransportError && error.code === 'worktree-has-work') {
                setAttempt((count) => count + 1);
                return;
            }

            close();
            showRemoveFailure(error);
        } finally {
            setBusy(false);
            worktreeLists.reload(endpointId, request.folder);
        }
    };

    return (
        <PromptDialog
            open={request !== null}
            title={set === null ? t('removeWorktree.title') : t('removeWorktree.setTitle', { branch: set.branch })}
            description={
                shown === null ? (
                    t('removeWorktree.counting')
                ) : failure !== null ? (
                    failure
                ) : (
                    <>
                        {force ? t('removeWorktree.setHolding', { work }) : t('removeWorktree.setClean', { count: set?.members.length ?? 0 })}
                        {stopping && <StoppingNote working={working} />}
                    </>
                )
            }
            confirmLabel={stopping ? t('removeWorktree.stopAndRemove') : force ? t('panels:worktree.remove.anyway') : t('common:action.remove')}
            danger
            busy={busy || shown === null || failure !== null}
            secondary={
                request !== null && force
                    ? {
                          label: t('removeWorktree.mergeFirst'),
                          onClick: () => {
                              close();
                              worktreeSetMergeDialog.set(request);
                          }
                      }
                    : undefined
            }
            onConfirm={() => void confirm()}
            onOpenChange={close}
        />
    );
}
