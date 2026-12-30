import { Tooltip } from '@adecore/ui';
import { MachineGlyph } from '@/machines/MachineGlyph';
import { useEndpoints } from '@/state/endpoints';
import { isThisMachine, listedEndpoints } from '@/state/local-machine';
import { useServers } from '@/state/server';

/* The machine a row is on, by its icon. Nothing for this machine, or while there is only one. */
export function OtherMachine({ endpointId }: { endpointId: string }) {
    const endpoints = listedEndpoints(useEndpoints((state) => state.endpoints));
    const icon = useServers((state) => state.byEndpoint[endpointId]?.icon ?? null);
    const label = endpoints.find((endpoint) => endpoint.id === endpointId)?.label;

    if (label === undefined || endpoints.length < 2 || isThisMachine(endpointId)) {
        return null;
    }

    return (
        <Tooltip label={label}>
            <span className="flex shrink-0 items-center text-text-faint">
                <MachineGlyph icon={icon} size={14} />
                <span className="sr-only">{label}</span>
            </span>
        </Tooltip>
    );
}
