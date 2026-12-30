import type { ReactNode } from 'react';
import { useEndpoints } from '@/state/endpoints';
import { ConnectionProvider } from '@/workspace/ConnectionProvider';
import { machineIn } from '@/workspace/connections';
import { useHomeMachine } from './home-machine';

/* Puts what stands beside the page on the machine that keeps Home, and draws nothing while there is none. */
export function HomeMachineScope({ children }: { children: ReactNode }) {
    const { machine } = useHomeMachine();
    const endpoints = useEndpoints((state) => state.endpoints);
    const connection = machine === null ? null : machineIn(endpoints, machine.id);

    return connection === null ? null : <ConnectionProvider connection={connection}>{children}</ConnectionProvider>;
}
