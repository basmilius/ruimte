import { IconButton } from '@adecore/ui';
import clsx from 'clsx';
import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { awaitingApproval, runsWaiting } from '@/routines/agenda';
import { useRoutineList } from '@/routines/routine-list';
import { useEndpointId } from '@/state/current-endpoint';
import { useUnseenFailures } from '@/state/routine-failures';
import { toggleRoutines } from '@/state/routines-stage';
import { useKeyOf } from '@/surface/shortcut-overrides';

/*
 * The clock in the rail, with a dot while a routine waits for approval, a run waits for a person or a run
 * failed that nobody looked at. What waits colors the dot first. Absent on a machine without routines.
 * `bound` is false where the shortcut does nothing, as on Home.
 */
export function RoutinesButton({ bound = true }: { bound?: boolean }) {
    const { t } = useTranslation('routines');
    const endpointId = useEndpointId();
    const list = useRoutineList(endpointId);
    const routinesKey = useKeyOf('routines');
    const entries = list?.status === 'ready' ? list.result.routines : [];
    const failed = useUnseenFailures(endpointId, entries).length;
    if (list === null) {
        return null;
    }
    const attention = awaitingApproval(entries).length + runsWaiting(entries).length;
    const label = [
        t('toolbar.routines'),
        attention > 0 ? t('toolbar.attention', { count: attention }) : null,
        failed > 0 ? t('toolbar.failed', { count: failed }) : null
    ];
    const marked = attention > 0 || failed > 0;
    return (
        <IconButton
            icon={Clock}
            label={label.filter((part) => part !== null).join(', ')}
            kbd={bound ? routinesKey : undefined}
            tooltipSide="left"
            className={marked ? 'relative' : undefined}
            onClick={toggleRoutines}
        >
            {marked && (
                <span
                    aria-hidden="true"
                    className={clsx(
                        'pointer-events-none absolute top-1 right-1 size-1.5 rounded-full',
                        attention > 0 ? 'bg-status-needs-you' : 'bg-status-error'
                    )}
                />
            )}
        </IconButton>
    );
}
