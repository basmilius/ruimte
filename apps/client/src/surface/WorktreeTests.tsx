import { Icon, Tooltip, useNow } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import type { WorktreeSize, WorktreeTests } from '@ruimte/contracts';
import clsx from 'clsx';
import { CircleCheck, CircleDashed, CirclePlay, CircleX, Clock, History, ShieldQuestion, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { readTests, type TestsTone } from '@/worktree-rules/worktree-tests';

const LOOKS: Record<TestsTone, { icon: LucideIcon; className: string }> = {
    passed: { icon: CircleCheck, className: 'text-status-idle' },
    failed: { icon: CircleX, className: 'text-status-error' },
    old: { icon: History, className: 'text-status-needs-you' },
    running: { icon: CirclePlay, className: 'text-status-running' },
    waiting: { icon: Clock, className: 'text-text-muted' },
    approval: { icon: ShieldQuestion, className: 'text-status-needs-you' },
    none: { icon: CircleDashed, className: 'text-text-muted' }
};

/*
 * How the tests in a worktree went. One line for a list, cut short where it does not fit, with the whole text in its
 * tooltip. `detailed` writes everything out and adds when they ran and whether anything changed since, for who decides about a merge.
 */
export function WorktreeTestsLine({ tests, detailed = false, className }: { tests: WorktreeTests; detailed?: boolean; className?: string }) {
    useTranslation('panels');
    useFormatLocale();
    const now = useNow(30_000);
    const { tone, text, detail } = readTests(tests, now);
    const look = LOOKS[tone];

    if (!detailed) {
        return (
            <Tooltip label={detail === null ? text : `${text}. ${detail}`}>
                <span className={clsx('relative flex min-w-0 items-center gap-2 text-xs', look.className, className)}>
                    <Icon icon={look.icon} size={14} className="shrink-0" />
                    <span className="truncate">{text}</span>
                </span>
            </Tooltip>
        );
    }

    return (
        <span className={clsx('flex min-w-0 items-start gap-2 text-xs', className)}>
            <Icon icon={look.icon} size={14} className={clsx('mt-px shrink-0', look.className)} />
            <span className="flex min-w-0 flex-col">
                <span className={clsx('min-w-0 break-words', look.className)}>{text}</span>
                {detail !== null && <span className="text-text-muted">{detail}</span>}
            </span>
        </span>
    );
}

/* The lines a worktree added and deleted over the branch it was made from. */
export function LineCounts({ size, className }: { size: WorktreeSize; className?: string }) {
    const { t } = useTranslation('panels');
    useFormatLocale();

    return (
        <span
            role="img"
            aria-label={t('worktree.size.lines', { added: formatNumber(size.added), deleted: formatNumber(size.deleted) })}
            className={clsx('flex shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums', className)}
        >
            <span className="text-status-idle">+{formatNumber(size.added)}</span>
            <span className="text-status-error">-{formatNumber(size.deleted)}</span>
        </span>
    );
}
