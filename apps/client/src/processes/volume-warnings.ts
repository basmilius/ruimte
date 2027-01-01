import { formatBytes } from '@adecore/ui/format';
import type { ProcessesAlerts, VolumeAlert } from '@ruimte/contracts';
import i18next from 'i18next';
import { z } from 'zod';
import { useEndpoints } from '@/state/endpoints';
import { useProcessWarnings } from '@/state/processes';
import { storedJson } from '@/state/stored-json';
import { useToasts } from '@/state/toasts';

type Told = Record<string, Record<string, number>>;

/* When each nearly full volume a person was told about got low, by machine, so a reload or a second window does not say it again. */
const told = storedJson<Told>('ruimte.volumeWarningsTold', z.record(z.string(), z.record(z.string(), z.number())));

function toastId(endpointId: string, volumeId: string): string {
    return `volume-low:${endpointId}:${volumeId}`;
}

/* A full disk concerns no node, so nothing outside the processes panel would show it: a toast says it once. */
export function receiveWarnings(endpointId: string, { alerts, volumes = [] }: Pick<ProcessesAlerts, 'alerts' | 'volumes'>): void {
    const before = useProcessWarnings.getState().volumesByEndpoint[endpointId] ?? [];
    useProcessWarnings.getState().setAlerts(endpointId, alerts, volumes);

    for (const gone of before.filter((volume) => !volumes.some((entry) => entry.id === volume.id))) {
        useToasts.getState().dismiss(toastId(endpointId, gone.id));
    }

    // The toast stays until the disk has room, so its figure has to follow.
    for (const volume of volumes.filter((entry) => useToasts.getState().toasts.some((toast) => toast.id === toastId(endpointId, entry.id)))) {
        tell(endpointId, volume);
    }

    const fresh = volumes.filter((volume) => !before.some((entry) => entry.id === volume.id && entry.since === volume.since));

    if (fresh.length === 0) {
        return;
    }

    const known = told.read() ?? {};
    told.write({ ...known, [endpointId]: Object.fromEntries(volumes.map((volume) => [volume.id, volume.since])) });

    for (const volume of fresh.filter((entry) => known[endpointId]?.[entry.id] !== entry.since)) {
        tell(endpointId, volume);
    }
}

function tell(endpointId: string, { id, free, total, folder }: VolumeAlert): void {
    const machine = useEndpoints.getState().endpoints.find((entry) => entry.id === endpointId)?.label ?? endpointId;

    useToasts.getState().show({
        id: toastId(endpointId, id),
        kind: 'error',
        title: i18next.t('processes:volume.toastTitle', { machine }),
        description: i18next.t('processes:volume.toastBody', { free: formatBytes(free), total: formatBytes(total), folder }),
        // Whoever was away when the disk filled up still finds it.
        persist: true
    });
}
