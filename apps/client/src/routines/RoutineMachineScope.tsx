import type { ReactNode } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { useOptionalConnection } from '@/workspace/context';

/* What a routine under it reads of its machine: the agents, the accounts and the chat of a run. Nothing for a machine this client no longer knows. */
export function RoutineMachineScope({ endpointId, children }: { endpointId: string; children: ReactNode }) {
    const own = useOptionalConnection();
    const endpoints = useEndpoints((state) => state.endpoints);
    const connection = own?.endpointId === endpointId ? own : machineIn(endpoints, endpointId);

    return connection === null ? null : <ConnectionProvider connection={connection}>{children}</ConnectionProvider>;
}
