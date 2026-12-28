import { useRoutineList } from '@/routines/routine-list';

function HeldMachine({ endpointId }: { endpointId: string }) {
    useRoutineList(endpointId);

    return null;
}

/* Keeps the routines of several machines read while the caller is on screen, for a list over all of them. */
export function HeldRoutines({ endpointIds }: { endpointIds: readonly string[] }) {
    return [...new Set(endpointIds)].map((endpointId) => <HeldMachine key={endpointId} endpointId={endpointId} />);
}
