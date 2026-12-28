import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import type { SidebarGroup } from '@/surface/sidebar-rows';

/* A machine, or a project on one, whose rows are missing from a list over every project. */
export interface IncompleteSource {
    label: string;
    /* Only for a whole machine, since two of them may have the same name. */
    endpointId?: string;
    /* `routines` is a machine that gave its projects and not its routines. */
    state: SidebarGroup['state'] | 'routines';
}

/* Names what a list leaves out, so a machine that is away is not read as one with nothing to say. */
export function IncompleteSources({ sources, className }: { sources: readonly IncompleteSource[]; className?: string }) {
    const { t } = useTranslation('shell');

    if (sources.length === 0) {
        return null;
    }

    return (
        <div className={clsx('text-xs text-text-muted', className)} role="status">
            <p>{t('sidebar.incomplete')}</p>
            {sources.map(({ label, endpointId, state }) => (
                <p key={endpointId ?? label}>
                    {label}: {t(`sidebar.source.${state}`)}
                </p>
            ))}
        </div>
    );
}
