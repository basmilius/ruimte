import clsx from 'clsx';
import { RUIMTE_MARK_PATH, RUIMTE_MARK_VIEW_BOX } from '@/ui/ruimte-mark-path';

interface RuimteMarkProps {
    size?: number;
    className?: string;
}

/*
 * The R of Ruimte in one color, for a row that sits beside Lucide icons: `currentColor` lets it go
 * muted, accent or red with its row. For sizes below 24 pixels.
 */
export function RuimteMark({ size = 12, className }: RuimteMarkProps) {
    return (
        <svg aria-hidden viewBox={RUIMTE_MARK_VIEW_BOX} width={size} height={size} fill="currentColor" className={clsx('shrink-0', className)}>
            <path d={RUIMTE_MARK_PATH} />
        </svg>
    );
}
