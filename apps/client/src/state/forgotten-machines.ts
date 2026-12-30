import { create } from 'zustand';
import { storedJson, stringList } from '@/state/stored-json';

export const FORGOTTEN_MACHINES_STORAGE_KEY = 'ruimte.machines.forgotten';

const stored = storedJson<string[]>(FORGOTTEN_MACHINES_STORAGE_KEY, stringList);

/*
 * The machines of the account a person forgot on this client, by machine id. The account still lists them, so Home
 * would open them again without this.
 */
export const useForgottenMachines = create<{ ids: readonly string[] }>(() => ({ ids: stored.read() ?? [] }));

function keep(ids: string[]): void {
    stored.write(ids);
    useForgottenMachines.setState({ ids });
}

export function markForgotten(machineId: string): void {
    const { ids } = useForgottenMachines.getState();

    if (!ids.includes(machineId)) {
        keep([...ids, machineId]);
    }
}

export function unmarkForgotten(machineId: string): void {
    const { ids } = useForgottenMachines.getState();

    if (ids.includes(machineId)) {
        keep(ids.filter((id) => id !== machineId));
    }
}

/* A machine that left the account is new to this client when it comes back. */
export function pruneForgotten(accountMachineIds: ReadonlySet<string>): void {
    const { ids } = useForgottenMachines.getState();
    const left = ids.filter((id) => accountMachineIds.has(id));

    if (left.length < ids.length) {
        keep(left);
    }
}

export function reloadForgottenMachines(): void {
    useForgottenMachines.setState({ ids: stored.read() ?? [] });
}
