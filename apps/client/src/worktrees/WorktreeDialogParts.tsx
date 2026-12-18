import { Field, FieldHint, Segmented, Switch } from '@adecore/ui';
import type { WorktreeMergeStrategy } from '@ruimte/contracts';
import { useTranslation } from 'react-i18next';
import { useSettings } from '@/state/settings';
import { nodeNames } from '@/worktree-rules/worktree-rows';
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

/* Why a removal stops an agent first: the nodes working there, or an agent the machine said is still working. */
export function StoppingNote({ working }: { working: readonly { title: string; kind: string }[] }) {
    const { t } = useTranslation('shell');

    return (
        <span className="mt-2 block text-sm text-status-needs-you">
            {working.length > 0 ? t('removeWorktree.working', { count: working.length, names: nodeNames(working) }) : t('removeWorktree.agentWorking')}
        </span>
    );
}
