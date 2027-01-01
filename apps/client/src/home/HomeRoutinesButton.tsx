import { HeldRoutines } from '@/routines/HeldRoutines';
import { RoutinesClock } from '@/routines/RoutinesButton';
import { useHomeRoutines } from './home-routines';

export function HomeRoutinesButton() {
    const { answering, ready } = useHomeRoutines();

    return (
        <>
            <HeldRoutines endpointIds={answering} />
            <RoutinesClock machines={ready.map(({ endpointId, result }) => ({ endpointId, routines: result.routines }))} />
        </>
    );
}
