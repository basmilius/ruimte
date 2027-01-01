import i18next from 'i18next';
import { useEndpoints } from '@/state/endpoints';
import { rowForAccountMachine, usePulsarMachines } from '@/state/pulsar-machines';
import { TransportError, type Transport } from '@/transport-api/transport';
import { pool, transportFor } from '@/transport/index';
import { openAccountMachine } from '@/workspace/account-machines';
import { MachineLinks } from './ensure-machine';

const links = new MachineLinks({
    rowFor: (id) => rowForAccountMachine(id, useEndpoints.getState().endpoints),
    createRow: (id) => {
        const machine = usePulsarMachines.getState().machines?.find((entry) => entry.id === id);
        if (!machine) {
            throw new Error(i18next.t('machines:link.notOnAccount'));
        }
        return openAccountMachine(machine);
    },
    connection: (endpointId) => pool.statusOf(endpointId),
    hold: (endpoint) => pool.hold(endpoint),
    subscribe: (endpointId, handler) => pool.subscribeStatus(endpointId, handler),
    reconnect: (endpointId) => pool.reconnect(endpointId)
});

/*
 * The one way to bring a machine up before working on it, by row id or machine id: a paired row, a
 * row opened from the account, or a machine only the account list has. Resolves with the row id once
 * the link is open; see `MachineLinks` for the rules.
 */
export function ensureMachine(id: string, signal?: AbortSignal): Promise<string> {
    return links.ensure(id, signal);
}

/* The row id and the transport of a machine that was brought up; refuses when its link went again in the meantime. */
export async function connectedTransport(id: string): Promise<{ endpointId: string; transport: Transport }> {
    const endpointId = await ensureMachine(id);
    const transport = transportFor(endpointId);

    if (!transport) {
        throw new TransportError('not-connected', i18next.t('project:error.machineDisconnected'));
    }

    return { endpointId, transport };
}
