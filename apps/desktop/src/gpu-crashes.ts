/* The graphics as Chromium reports them after a crash. A field it does not give is left out. */
export interface GpuState {
    readonly vendor?: string;
    readonly device?: string;
    readonly driver?: string;

    /* `gpu_compositing` of Electron's feature status, such as `enabled` or `disabled_software`. */
    readonly compositing?: string;
}

export interface GpuReport extends GpuState {
    /* Crashes of the GPU process in this run, this one included. */
    readonly crashes: number;
}

interface GpuCrash {
    readonly reason: string;
    readonly exitCode: number;
}

interface GpuCrashSeams {
    state(): Promise<GpuState>;
    report(crash: GpuCrash, gpu: GpuReport): void;
    later(run: () => void, ms: number): void;
}

// Time for Chromium to restart the GPU process or fall back to software rendering, so the report can say which.
export const GPU_SETTLE_MS = 5000;

/* Counts the crashes of the GPU process in this run. Crashes within `GPU_SETTLE_MS` of the first go out as one report. */
export class GpuCrashes {
    private crashes = 0;
    private last: GpuCrash | null = null;
    private readonly seams: GpuCrashSeams;

    constructor(seams: GpuCrashSeams) {
        this.seams = seams;
    }

    crashed(crash: GpuCrash): void {
        const settling = this.last !== null;
        this.crashes++;
        this.last = crash;

        if (!settling) {
            this.seams.later(() => void this.settle(), GPU_SETTLE_MS);
        }
    }

    private async settle(): Promise<void> {
        const state = await this.seams.state();
        const crash = this.last;
        this.last = null;

        if (crash !== null) {
            this.seams.report(crash, { ...state, crashes: this.crashes });
        }
    }
}

/* The active GPU of `app.getGPUInfo('basic')`, which Electron types as unknown. */
export function gpuOf(info: unknown): Pick<GpuState, 'vendor' | 'device' | 'driver'> {
    const devices = isRecord(info) && Array.isArray(info.gpuDevice) ? info.gpuDevice.filter(isRecord) : [];
    const gpu = devices.find((device) => device.active === true) ?? devices[0];

    if (gpu === undefined) {
        return {};
    }

    return {
        ...(typeof gpu.vendorId === 'number' ? { vendor: hexId(gpu.vendorId) } : {}),
        ...(typeof gpu.deviceId === 'number' ? { device: hexId(gpu.deviceId) } : {}),
        ...(typeof gpu.driverVersion === 'string' && gpu.driverVersion !== '' ? { driver: driverLabel(gpu.driverVersion) } : {})
    };
}

function hexId(id: number): string {
    return `0x${id.toString(16).padStart(4, '0')}`;
}

/* A Windows driver version has four numbers, which the scrubber can take for an IP address. */
function driverLabel(version: string): string {
    return version.replace(/^(\d+\.\d+\.\d+)\.(\d+)$/, '$1 build $2');
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}
