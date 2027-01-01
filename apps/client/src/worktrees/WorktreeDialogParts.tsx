import { Button, Field, FieldHint, Segmented, Switch } from '@adecore/ui';
import type { Worktree, WorktreeMergeStrategy } from '@ruimte/contracts';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { focusChat } from '@/plan/plan-actions';
import { useSettings } from '@/state/settings';
import { LineCounts, WorktreeTestsLine } from '@/surface/WorktreeTests';
import { nodeNames, sizeSentence } from '@/worktree-rules/worktree-rows';
import { testsFailed } from '@/worktree-rules/worktree-tests';
import { MERGE_STRATEGIES, mergeStrategyLabel, mergeStrategyLine } from '@/worktrees/worktree-merge';

/* The parts the merge and remove dialogs of a worktree and of a set of worktrees have in common. */

export function CommitFirstRow({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
    const { t } = useTranslation('shell');

    return (
        <div className="mt-4">
            <label className="flex items-center justify-between gap-3">
                <span className="text-sm text-text">{t('merge.commitFirst')}</span>
                <Switch label={t('merge.commitFirst')} checked={checked} onCheckedChange={onChange} />
            </label>
            {!checked && <FieldHint>{t('merge.commitFirstHint')}</FieldHint>}
        </div>
    );
}

/* The strategy is remembered on this client, so the field reads and writes it itself. */
export function MergeStrategyField() {
    const { t } = useTranslation('shell');
    const strategy = useSettings((state) => state.worktreeMergeStrategy);

    return (
        <Field group label={t('merge.strategy')} hint={mergeStrategyLine(strategy)} className="mt-4">
            <Segmented
                label={t('merge.strategy')}
                value={strategy}
                options={MERGE_STRATEGIES.map((value) => ({ id: value, label: mergeStrategyLabel(value) }))}
                onValueChange={(value: WorktreeMergeStrategy) => useSettings.getState().update({ worktreeMergeStrategy: value })}
            />
        </Field>
    );
}

/* How much a worktree changed and how the tests in it went. `onView` opens its changes. */
export function MergeSummary({ worktree, name, onView }: { worktree: Worktree; name?: string; onView?(): void }) {
    const { t } = useTranslation('panels');
    const { size, tests } = worktree;

    return (
        <div className="mt-3 flex flex-col gap-1 text-xs text-text-muted">
            {name !== undefined && <span className="truncate font-mono text-text">{name}</span>}
            {size !== undefined && (
                <span className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 grow">{sizeSentence(worktree)}</span>
                    <LineCounts size={size} />
                </span>
            )}
            {tests !== undefined && <WorktreeTestsLine tests={tests} detailed />}
            {onView !== undefined && (
                <Button size="xs" variant="secondary" className="mt-1 self-start" onClick={onView}>
                    {t('worktree.menu.view')}
                </Button>
            )}
        </div>
    );
}

/* The button that merges: plain once tests failed, so it takes a choice and not a habit. */
export function MergeConfirm({ worktrees, stops, disabled, onClick }: { worktrees: readonly Worktree[]; stops: boolean; disabled: boolean; onClick(): void }) {
    const { t } = useTranslation('shell');
    const failed = worktrees.some(({ tests }) => testsFailed(tests));

    return (
        <Button variant={failed ? 'secondary' : 'primary'} disabled={disabled} onClick={onClick}>
            {failed ? t(stops ? 'merge.stopAndMergeAnyway' : 'merge.mergeAnyway') : t(stops ? 'merge.stopAndMerge' : 'merge.merge')}
        </Button>
    );
}

/* Who worked in what is merged and what the merge does to it, with a way to that chat, which a hidden agent has nowhere else. */
export function WorkedByLine({ stops, chat, onOpen }: { stops: string | null; chat: { id: string; title: string } | null; onOpen(): void }) {
    const { t } = useTranslation(['shell', 'panels']);

    if (stops === null && chat === null) {
        return null;
    }

    return (
        <div className="mt-2 flex items-start justify-between gap-3 text-sm">
            <p className={clsx('min-w-0', stops === null ? 'text-text-muted' : 'text-status-needs-you')}>{stops ?? t('merge.madeBy', { name: chat?.title })}</p>
            {chat !== null && (
                <Button
                    size="xs"
                    className="shrink-0"
                    onClick={() => {
                        onOpen();
                        focusChat(chat.id);
                    }}
                >
                    {t('panels:file.agent.openChat')}
                </Button>
            )}
        </div>
    );
}

/* Why a removal stops an agent first: the nodes working there, or an agent the machine said is still working. */
export function StoppingNote({ working }: { working: readonly { title: string; kind: string }[] }) {
    const { t } = useTranslation('shell');

    return (
        <span className="mt-2 block text-sm text-status-needs-you">
            {working.length > 0 ? t('removeWorktree.working', { count: working.length, names: nodeNames(working) }) : t('removeWorktree.agentWorking')}
        </span>
    );
}
