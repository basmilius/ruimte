import { createContext, useContext } from 'react';
import type { Transport } from '../transport-api/transport';
import type { Connection } from './connections';

/* What code on screen reads of its machine. The document clients belong to the open project, which only a workspace has. */
export type MachineConnection = Omit<Connection, 'projects' | 'drawings' | 'diagrams'>;

export const ConnectionContext = createContext<MachineConnection | null>(null);

/* Null outside a workspace, which is where the palette, the settings and the toasts live. */
export function useOptionalConnection(): MachineConnection | null {
    return useContext(ConnectionContext);
}

/* Throws outside a provider on purpose. A component that needs a daemon has to sit in a workspace, or under a `ConnectionProvider` of its own as a chat of Home does. */
export function useConnection(): MachineConnection {
    const connection = useContext(ConnectionContext);
    if (!connection) {
        throw new Error('This component reads a daemon, so it has to be rendered inside a workspace');
    }
    return connection;
}

export function useTransport(): Transport {
    return useConnection().transport;
}
