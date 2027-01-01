import { useEffect } from 'react';
import { nameOf, type MachineEntry } from '@/machines/machine-list';
import { useKeptMachineEntries } from '@/machines/use-machine-entries';
import { LOCAL_ENDPOINT_ID, useEndpoints } from '@/state/endpoints';
import { useHome } from '@/state/home';
import { hasLocalMachine, listedEndpoints } from '@/state/local-machine';
import { fireAndForget } from '@/transport-api/transport';
import { pool } from '@/transport/index';
import { useOpenEndpoints } from '@/transport/status';
import { machineFor, restoreRows } from '@/workspace/connections';
import { ensureMachine } from '@/workspace/reach';

export interface HomeMachine {
    /* The row it has here, or the id the account knows it by while there is no row. */
    id: string;
    name: string;
    entry: MachineEntry;
}

export function homeMachines(entries: readonly MachineEntry[]): HomeMachine[] {
    return entries.map((entry) => ({ id: entry.endpoint?.id ?? entry.id, name: nameOf(entry), entry }));
}

/* The machine that keeps the Home of this client: the one a person picked while it is still there, else this machine, else the only one. */
export function homeMachineOf(machines: readonly HomeMachine[], picked: string | null, local: boolean): HomeMachine | null {
    return (
        machines.find((machine) => picked !== null && (machine.id === picked || machine.entry.id === picked)) ??
        (local ? machines.find((machine) => machine.id === LOCAL_ENDPOINT_ID) : undefined) ??
        (machines.length === 1 ? machines[0]! : null)
    );
}

export function useHomeMachine(): { machine: HomeMachine | null; machines: HomeMachine[] } {
    const machines = homeMachines(useKeptMachineEntries());
    const picked = useHome((state) => state.machine);

    return { machine: homeMachineOf(machines, picked, hasLocalMachine()), machines };
}

/*
 * A link to every machine of the person for as long as Home is on screen, since its first column says what goes
 * on at each of them. The machine of Home itself is the active one meanwhile, so what a person does there lands on it.
 */
export function useHomeHolds(homeMachineId: string | null): void {
    const endpoints = useEndpoints((state) => state.endpoints);
    const open = useOpenEndpoints();
    const unopened = homeMachines(useKeptMachineEntries())
        // One without a broker cannot be opened, and counts from the moment it has one.
        .filter(({ entry }) => entry.endpoint === null && entry.machine?.brokerUrl !== null)
        .map(({ id }) => id)
        .join('\n');

    useEffect(() => {
        const listed = listedEndpoints(endpoints);

        // What waits, was snoozed or was seen on a machine is only known through its clients, which a project makes otherwise.
        for (const { id } of listed) {
            machineFor(id);
        }

        const releases = listed.map((endpoint) => pool.hold(endpoint));

        return () => {
            for (const release of releases) {
                release();
            }
        };
    }, [endpoints]);

    // After the holds above, and only when Home opens: a failed attempt changes a row, which takes those holds again.
    useEffect(() => {
        for (const endpointId of pool.ids()) {
            pool.retry(endpointId, 'person');
        }
    }, []);

    // A machine only the account knows gets its row here, and with it the hold above.
    useEffect(() => {
        const gone = new AbortController();

        for (const id of unopened === '' ? [] : unopened.split('\n')) {
            void fireAndForget('ensureMachine', ensureMachine(id, gone.signal));
        }

        return () => gone.abort();
    }, [unopened]);

    useEffect(() => {
        for (const endpointId of open) {
            restoreRows(endpointId);
        }
    }, [open]);

    useEffect(() => {
        const { activeId, setActive, endpoints: rows } = useEndpoints.getState();

        if (homeMachineId !== null && homeMachineId !== activeId && rows.some((row) => row.id === homeMachineId)) {
            setActive(homeMachineId);
            pool.retry(homeMachineId, 'person');
        }
    }, [homeMachineId, endpoints]);
}
