import { Icon } from '@adecore/ui';
import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';

/* The chevron that takes the place of a row's mark while the row, a `group`, has the pointer or the keyboard. The mark shares its grid cell. */
export function FoldChevron({ open }: { open: boolean }) {
    return (
        <Icon
            icon={ChevronRight}
            size={14}
            className={clsx('col-start-1 row-start-1 hidden group-hover:block group-focus-visible:block', open && 'rotate-90')}
        />
    );
}
