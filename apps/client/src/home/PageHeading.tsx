import { Icon } from '@adecore/ui';
import { formatClock, formatDay, useFormatLocale } from '@adecore/ui/format';
import type { HomeDocument } from '@ruimte/contracts';
import clsx from 'clsx';
import { CalendarClock, MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ColumnCount } from './columns';

/* What the page says on top, with who wrote it and when. */
export function PageHeading({ document, count, away }: { document: HomeDocument; count: ColumnCount; away: boolean }) {
    const { t } = useTranslation('home');
    useFormatLocale();
    const { heading, updatedAt } = document;

    if (heading === null) {
        return null;
    }

    const when = updatedAt === null ? null : `${formatDay(updatedAt)}, ${formatClock(updatedAt)}`;

    return (
        <header className="flex shrink-0 flex-col gap-1">
            <p className={clsx('flex items-center gap-1.5 text-xs text-text-muted', away && 'opacity-50')}>
                <Icon icon={heading.routine === true ? CalendarClock : MessageSquare} size={12} />
                <span className="min-w-0 truncate">{[heading.from ?? t('page.fromChat'), when].filter((part) => part !== null).join(', ')}</span>
            </p>
            <h1 className={clsx('text-lg text-pretty text-text', count === 3 && 'max-w-[60ch]')}>{heading.title}</h1>
        </header>
    );
}
