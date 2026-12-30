import { Icon, useNow } from '@adecore/ui';
import { formatMoment, useFormatLocale } from '@adecore/ui/format';
import type { HomeDocument } from '@ruimte/contracts';
import clsx from 'clsx';
import { CalendarClock, MessageSquare } from 'lucide-react';
import type { ColumnCount } from './columns';

/* What the page says on top, with who wrote it and when, unless that is the Home chat right below it. */
export function PageHeading({ document, count, old }: { document: HomeDocument; count: ColumnCount; old: boolean }) {
    'use no memo';
    useFormatLocale();
    const { heading } = document;
    // A card that changed later does not make the heading a new one.
    const writtenAt = heading?.at ?? document.updatedAt;
    // Past midnight the same page is one of yesterday.
    const now = useNow(60_000, writtenAt !== null);

    if (heading === null) {
        return null;
    }

    const when = writtenAt === null ? null : formatMoment(writtenAt, now);

    return (
        <header className="flex shrink-0 flex-col gap-1">
            {heading.from !== undefined && (
                <p className={clsx('flex items-center gap-1.5 text-xs text-text-muted', old && 'opacity-50')}>
                    <Icon icon={heading.routine === true ? CalendarClock : MessageSquare} size={12} />
                    <span className="min-w-0 truncate">{[heading.from, when].filter((part) => part !== null).join(', ')}</span>
                </p>
            )}
            <h1 className={clsx('text-lg font-semibold text-pretty text-text', count === 3 && 'max-w-[60ch]')}>{heading.title}</h1>
        </header>
    );
}
