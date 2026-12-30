import { Icon, SectionLabel } from '@adecore/ui';
import { formatNumber, useFormatLocale } from '@adecore/ui/format';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { useFolded, useHome } from '@/state/home';

const OWN_PLACE = 'own';
/* The lists that begin folded, kept by the ones a person opened. */
const OPENED_PLACE = 'own:opened';

interface FoldingSectionProps {
    id: string;
    label: string;
    count?: number;
    /* Folded until a person opens it. */
    beginsFolded?: boolean;
    children: ReactNode;
}

/* A list of the first column under its heading, folded for as long as this client keeps it so. */
export function FoldingSection({ id, label, count, beginsFolded = false, children }: FoldingSectionProps) {
    // Formatted numbers follow the locale, which the compiler cannot see.
    'use no memo';
    useFormatLocale();
    const place = beginsFolded ? OPENED_PLACE : OWN_PLACE;
    const listed = useFolded(place, id);
    const folded = beginsFolded ? !listed : listed;
    const panel = useId();

    return (
        <section className="flex min-w-0 flex-col">
            <SectionLabel render={<h2 />}>
                <button
                    type="button"
                    className="flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-left hover:text-text"
                    aria-expanded={!folded}
                    aria-controls={panel}
                    onClick={() => useHome.getState().setFolded(place, id, !listed)}
                >
                    <span className="min-w-0 truncate">{label}</span>
                    {count !== undefined && <span className="tabular-nums text-text-faint">{formatNumber(count)}</span>}
                    <span className="grow" />
                    <Icon icon={folded ? ChevronRight : ChevronDown} size={12} className="shrink-0" />
                </button>
            </SectionLabel>
            <div id={panel} hidden={folded} className="min-w-0">
                {!folded && children}
            </div>
        </section>
    );
}
