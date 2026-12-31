import { useArtifactList } from '@/output/artifacts';

function HeldMachine({ endpointId }: { endpointId: string }) {
    useArtifactList(endpointId, {}, true);

    return null;
}

/* Keeps the Output of several machines that answer for it read while the caller is on screen, for a list over all of them. */
export function HeldOutput({ endpointIds }: { endpointIds: readonly string[] }) {
    return endpointIds.map((endpointId) => <HeldMachine key={endpointId} endpointId={endpointId} />);
}
