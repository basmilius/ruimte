import { Icon } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import clsx from 'clsx';
import { Hand } from 'lucide-react';
import { useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { HOME_COLUMNS, isInView } from './columns';
import { showColumn, usePager } from './pager-state';

const COLUMN_NAMES = ['own', 'first', 'second'] as const;

/* Which columns are in view and what waits in the first, whichever is in view. Nothing to say while all three are. */
export function PagerBars({ className }: { className?: string }) {
    // Formatted numbers follow the locale, which the compiler cannot see.
    'use no memo';
    const { t } = useTranslation('home');
    useFormatLocale();
    const count = usePager((state) => state.count);
    const first = usePager((state) => state.first);
    const waiting = usePager((state) => state.waiting);
    const bars = useRef<HTMLElement | null>(null);

    if (count === HOME_COLUMNS) {
        return null;
    }

    const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        const buttons = [...(bars.current?.querySelectorAll('button') ?? [])];
        const next = buttons[buttons.indexOf(event.target as HTMLButtonElement) + step];

        if (step === 0 || next === undefined) {
            return;
        }

        event.preventDefault();
        next.focus();
        showColumn(buttons.indexOf(next));
    };

    return (
        <nav ref={bars} aria-label={t('pager.label')} className={clsx('app-no-drag flex items-center gap-0.5', className)} onKeyDown={onKeyDown}>
            {COLUMN_NAMES.map((name, column) => {
                const shown = isInView(column, first, count);
                const waits = column === 0 && waiting > 0;

                return (
                    <button
                        key={name}
                        type="button"
                        className="grid h-8 place-items-center rounded-md px-1"
                        aria-label={waits ? t('pager.ownWaiting', { count: waiting, shown: formatNumber(waiting) }) : t(`pager.${name}`)}
                        aria-current={shown || undefined}
                        onClick={() => showColumn(column)}
                    >
                        {waits ? (
                            <span
                                className={clsx(
                                    'flex h-5 items-center gap-1 rounded-full px-1.5 text-xs font-medium tabular-nums',
                                    shown ? 'bg-status-needs-you text-bg' : 'bg-status-needs-you/16 text-status-needs-you'
                                )}
                            >
                                <Icon icon={Hand} size={12} />
                                {formatNumber(waiting)}
                            </span>
                        ) : (
                            <span className={clsx('h-[5px] w-5 rounded-full motion-safe:transition-colors', shown ? 'bg-text' : 'bg-text/20')} />
                        )}
                    </button>
                );
            })}
        </nav>
    );
}
