import { messageOf } from '@adecore/ui';
import i18next from 'i18next';
import { create } from 'zustand';
import { useEndpoints } from '@/state/endpoints';
import { usePulsarMachines } from '@/state/pulsar-machines';
import { serverInfoOf, useServers } from '@/state/server';
import { pool, transportFor } from '@/transport/index';
import { usePulsarAccount, withAccessToken } from '../pulsar/account';
import { accountRefusalText } from '../pulsar/account-refusal';
import { AutoRegistrar, announcedRecordOf, registerRetryDelay } from '../pulsar/auto-register';
import { refreshAccountMachines } from './account-machines';

/* Why a machine's last registration or record update failed, per machine id, while it waits for its retry. */
export const useRegistrationFailures = create<{ byMachine: Record<string, string> }>(() => ({ byMachine: {} }));

/*
 * Wires `AutoRegistrar` to the account this client is signed in to, the list the address book last
 * answered and the machines whose connection is open. The daemon signs, this client posts with its own
 * session. A sweep runs when any of those or what a machine says about itself change, and once more
 * when the earliest machine that failed, or the list itself, may be asked again.
 */
export function startAutoRegistration(): () => void {
    const registrar = new AutoRegistrar({
        sign: async (endpointId, accountId) => {
            const link = transportFor(endpointId);
            if (!link) {
                throw new Error(i18next.t('machines:link.notInList'));
            }
            const { registration } = await link.request('endpoint.signRegistration', { accountId });
            // Signing put the machine on the account; only the app on it was told it was on none.
            if (serverInfoOf(endpointId).accountId !== undefined) {
                useServers.getState().setAccount(endpointId, accountId);
            }
            return registration;
        },
        register: async (payload) => {
            await withAccessToken((client, token) => client.registerMachine(token, payload));
        }
    });

    let queued = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let listAsked: string | null = null;
    let listFailures = 0;
    const statusOffs = new Map<string, () => void>();

    const publishFailures = (): void => {
        const byMachine = Object.fromEntries(
            [...registrar.failedMachines()].map(([machineId, error]) => [machineId, accountRefusalText(error) ?? messageOf(error)])
        );
        const before = useRegistrationFailures.getState().byMachine;
        if (JSON.stringify(byMachine) !== JSON.stringify(before)) {
            useRegistrationFailures.setState({ byMachine });
        }
    };

    const clearRetry = (): void => {
        if (retryTimer) {
            clearTimeout(retryTimer);
            retryTimer = null;
        }
    };

    /* Signing in, or a restart that restored a session: the list is what says what is missing. A restart may well come before the network. */
    const askList = async (accountId: string): Promise<void> => {
        listAsked = accountId;
        await refreshAccountMachines();

        if (listAsked !== accountId || usePulsarMachines.getState().machines !== null) {
            return;
        }

        listFailures += 1;
        clearRetry();
        retryTimer = setTimeout(() => {
            listAsked = null;
            queue();
        }, registerRetryDelay(listFailures));
    };

    const sweep = async (): Promise<void> => {
        const { status, account } = usePulsarAccount.getState();
        const accountId = status === 'signed-in' ? (account?.id ?? null) : null;
        registrar.setAccount(accountId);
        if (accountId === null) {
            listAsked = null;
            listFailures = 0;
            publishFailures();
            return;
        }
        const { machines, removedMachineIds } = usePulsarMachines.getState();
        if (machines === null) {
            if (listAsked !== accountId) {
                await askList(accountId);
            }
            return;
        }
        listFailures = 0;
        const list = { records: new Map(machines.map((machine) => [machine.id, machine])), removed: new Set(removedMachineIds) };
        const { endpoints } = useEndpoints.getState();
        const open = endpoints.filter((endpoint) => endpoint.daemonId !== null && pool.statusOf(endpoint.id).status === 'open');
        const outcomes = await Promise.all(
            open.map(async (endpoint) => {
                const machineId = endpoint.daemonId!;
                const info = serverInfoOf(endpoint.id);
                const outcome = await registrar.consider(endpoint.id, machineId, list, announcedRecordOf(endpoint, info), info.accountId);
                if (outcome === 'failed') {
                    console.warn(`Could not update machine ${machineId} on the account`, registrar.failedMachines().get(machineId));
                }
                return outcome;
            })
        );
        publishFailures();
        if (outcomes.some((outcome) => outcome === 'registered' || outcome === 'removed')) {
            await refreshAccountMachines();
        }
        const retryAt = registrar.nextRetryAt();
        clearRetry();
        if (retryAt !== null) {
            retryTimer = setTimeout(queue, Math.max(0, retryAt - Date.now()));
        }
    };

    // Several stores change in one tick when a connection opens; one sweep is enough for all of them.
    const queue = (): void => {
        if (queued) {
            return;
        }
        queued = true;
        setTimeout(() => {
            queued = false;
            void sweep().catch((e: unknown) => console.warn('Adding machines to the account failed', e));
        }, 0);
    };

    const watchStatuses = (): void => {
        const ids = new Set(pool.ids());
        for (const [endpointId, off] of statusOffs) {
            if (!ids.has(endpointId)) {
                off();
                statusOffs.delete(endpointId);
            }
        }
        for (const endpointId of ids) {
            if (!statusOffs.has(endpointId)) {
                statusOffs.set(endpointId, pool.subscribeStatus(endpointId, queue));
            }
        }
    };

    watchStatuses();
    const offPool = pool.subscribe(() => {
        watchStatuses();
        queue();
    });
    const offAccount = usePulsarAccount.subscribe(queue);
    const offMachines = usePulsarMachines.subscribe(queue);
    const offEndpoints = useEndpoints.subscribe(queue);
    // `endpoint.changed` lands here, so a machine renamed from any client updates its record.
    const offServers = useServers.subscribe(queue);
    queue();

    return () => {
        offPool();
        offAccount();
        offMachines();
        offEndpoints();
        offServers();
        for (const off of statusOffs.values()) {
            off();
        }
        statusOffs.clear();
        clearRetry();
    };
}
