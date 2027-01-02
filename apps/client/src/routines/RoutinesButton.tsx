import { IconButton, type Shortcut } from '@adecore/ui';
import type { RoutineEntry } from '@ruimte/contracts';
import clsx from 'clsx';
import { Clock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRoutineList } from '@/routines/routine-list';
import { awaitingApproval, runsWaiting } from '@/routines/run-looks';
import { useEndpointId } from '@/state/current-endpoint';
import { unseenFailures, useRoutineFailures } from '@/state/routine-failures';
import { toggleRoutines, useRoutinesPanelShown } from '@/state/routines-panel';
import { useKeyOf } from '@/surface/shortcut-overrides';

/* The clock of the open project's machine. Absent on a machine without routines. */
export function RoutinesButton() {
    const endpointId = useEndpointId();
    const list = useRoutineList(endpointId);
    const routinesKey = useKeyOf('routines');

    return list !== null && <RoutinesClock machines={list.status === 'ready' ? [{ endpointId, routines: list.result.routines }] : []} kbd={routinesKey} />;
}

interface RoutinesClockProps {
    machines: readonly { endpointId: string; routines: readonly RoutineEntry[] }[];

    /* Left out where the shortcut does nothing, as on Home. */
    kbd?: Shortcut;
}

/*
 * The clock in the rail, with a dot while a routine waits for approval, a run waits for a person or a run
 * failed that nobody looked at, on any of the machines. What waits colors the dot first.
 */
export function RoutinesClock({ machines, kbd }: RoutinesClockProps) {
    const { t } = useTranslation('routines');
    const seen = useRoutineFailures((state) => state.seen);
    const open = useRoutinesPanelShown();
    const entries = machines.flatMap(({ routines }) => routines);
    const attention = awaitingApproval(entries).length + runsWaiting(entries).length;
    const failed = machines.reduce((sum, { endpointId, routines }) => sum + unseenFailures(routines, seen[endpointId]).length, 0);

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
            kbd={kbd}
            tooltipSide="left"
            active={open}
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
