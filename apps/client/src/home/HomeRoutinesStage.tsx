import { localTimeZone } from '@adecore/ui/format';
import { RoutinesSheet } from '@/routines/RoutinesStage';
import { IncompleteSources } from '@/sidebar/IncompleteSources';
import { useRoutinesStage } from '@/state/routines-stage';
import { useHomeRoutines } from './home-routines';

/* The week of every connected machine, on the clock of the device it is looked at on. */
export function HomeRoutinesStage() {
    const open = useRoutinesStage((state) => state.open);
    const { ready, waiting, missing } = useHomeRoutines();
    const loading = waiting && ready.every(({ result }) => result.routines.length === 0);

    return (
        <RoutinesSheet
            open={open}
            status={loading ? 'loading' : 'ready'}
            machines={ready}
            timeZone={localTimeZone() ?? 'UTC'}
            notice={<IncompleteSources className="shrink-0 border-b border-border px-4 py-2" sources={missing} />}
        />
    );
}
