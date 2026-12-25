import { constants } from 'node:fs';
import { access, stat, statfs } from 'node:fs/promises';
import type { VolumeAlert } from '@ruimte/contracts';

export const VOLUME_THRESHOLDS = {
    lowBytes: 5 * 1024 ** 3,
    /* A small disk is not low at five gigabytes, so it warns at this share of its size. */
    lowShare: 0.05,
    /* How far above the line a volume has to come before it can warn again. */
    recovery: 1.5,
    /* How far the free space has to move before clients hear it, as a share of the line. */
    step: 0.02
} as const;

/* How long a volume nobody sees stays known, so an unplugged disk or a share that drops does not warn again on its return. */
export const VOLUME_MEMORY_MS = 24 * 60 * 60_000;

export interface VolumeReading {
    /* The device number, which tells folders on the same volume apart from those on another. */
    device: string;
    free: number;
    total: number;
}

/* Null for a folder that went away, and for one nothing can be written to: a read-only volume never has room. */
export async function readVolume(folder: string): Promise<VolumeReading | null> {
    try {
        const [{ dev }, volume] = await Promise.all([stat(folder), statfs(folder), access(folder, constants.W_OK)]);

        return { device: String(dev), free: volume.bavail * volume.bsize, total: volume.blocks * volume.bsize };
    } catch {
        return null;
    }
}

interface VolumeWatchOptions {
    /* What the machine writes to. A volume goes by the first folder on it. */
    folders(): Promise<string[]>;
    read(folder: string): Promise<VolumeReading | null>;
    onChange(): void;
}

/* Which volumes the machine writes to are nearly full. It only says so; making room is up to a person. */
export class VolumeWatch {
    private readonly options: VolumeWatchOptions;
    private folders: string[] = [];
    private readonly readings = new Map<string, VolumeReading>();
    private readonly pending = new Set<string>();
    private readonly low = new Map<string, { since: number; seenAt: number; dismissed: boolean }>();
    private published: VolumeAlert[] = [];

    constructor(options: VolumeWatchOptions) {
        this.options = options;
    }

    alerts(): VolumeAlert[] {
        return this.published;
    }

    /* Stays quiet until the volume has recovered and gets low again. */
    dismiss(id: string): void {
        for (const [device, state] of this.low) {
            if (alertId(device) === id) {
                state.dismissed = true;
            }
        }

        this.publish(this.published.filter((alert) => alert.id !== id));
    }

    /* Each folder is judged as it answers, so a network share that hangs does not hold up the other volumes. */
    async check(at: number): Promise<void> {
        this.folders = [...new Set(await this.options.folders())];

        await Promise.all(this.folders.filter((folder) => !this.pending.has(folder)).map((folder) => this.readFolder(folder, at)));
    }

    private async readFolder(folder: string, at: number): Promise<void> {
        this.pending.add(folder);

        try {
            const reading = await this.options.read(folder);

            if (reading === null) {
                this.readings.delete(folder);
            } else {
                this.readings.set(folder, reading);
            }
        } finally {
            this.pending.delete(folder);
        }

        this.judge(at);
    }

    private judge(at: number): void {
        const volumes = new Map<string, VolumeReading & { folder: string }>();

        for (const folder of this.folders) {
            const reading = this.readings.get(folder);

            if (reading !== undefined && !volumes.has(reading.device)) {
                volumes.set(reading.device, { ...reading, folder });
            }
        }

        for (const [device, { seenAt }] of this.low) {
            if (!volumes.has(device) && at - seenAt > VOLUME_MEMORY_MS) {
                this.low.delete(device);
            }
        }

        const alerts: VolumeAlert[] = [];

        for (const { device, folder, free, total } of volumes.values()) {
            const known = this.low.get(device);
            const line = lineOf(total);

            if (free >= (known === undefined ? line : line * VOLUME_THRESHOLDS.recovery)) {
                this.low.delete(device);
                continue;
            }

            const state = { since: known?.since ?? at, seenAt: at, dismissed: known?.dismissed ?? false };
            this.low.set(device, state);

            if (!state.dismissed) {
                alerts.push({ id: alertId(device), folder, free, total, since: state.since });
            }
        }

        this.publish(alerts);
    }

    private publish(alerts: VolumeAlert[]): void {
        if (alerts.length === this.published.length && alerts.every((alert, i) => isSameWarning(alert, this.published[i]!))) {
            return;
        }

        this.published = alerts;
        this.options.onChange();
    }
}

function lineOf(total: number): number {
    return Math.min(VOLUME_THRESHOLDS.lowBytes, total * VOLUME_THRESHOLDS.lowShare);
}

/* The free space changes with every reading, which is no news to a client. */
function isSameWarning(alert: VolumeAlert, published: VolumeAlert): boolean {
    return (
        alert.id === published.id &&
        alert.folder === published.folder &&
        alert.since === published.since &&
        alert.total === published.total &&
        Math.abs(alert.free - published.free) < lineOf(alert.total) * VOLUME_THRESHOLDS.step
    );
}

function alertId(device: string): string {
    return `volume:${device}`;
}
