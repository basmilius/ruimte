import { CodedError } from '@adecore/agents';
import type { DeviceInfo } from '@ruimte/contracts';

type Target = Pick<DeviceInfo, 'backendId' | 'deviceId' | 'name'>;

interface Claim {
    readonly caller: string;
    readonly usedAt: number;
}

/* Longer than the build between two looks at an app, and than any one step on a device. */
export const CLAIM_IDLE_MS = 10 * 60_000;

export function deviceKey(device: Pick<DeviceInfo, 'backendId' | 'deviceId'>): string {
    return `${device.backendId}\u0000${device.deviceId}`;
}

function usedAgo(ms: number): string {
    const minutes = Math.floor(ms / 60_000);

    if (minutes < 1) {
        return 'less than a minute ago';
    }

    return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`;
}

/*
 * Which agent operates each device, in memory, so two agents never tap over each other. The first
 * call of an agent on a device claims it, until the terminal or chat behind that agent ends or it
 * left the device alone for `CLAIM_IDLE_MS`: a hidden agent that is done keeps its chat open for
 * hours. A daemon that restarts forgets every claim, as it forgets every session.
 */
export class DeviceClaims {
    private readonly claims = new Map<string, Claim>();
    private readonly now: () => number;

    constructor(now: () => number) {
        this.now = now;
    }

    /*
     * Claims the device for `caller`, or refuses while another agent holds it; the refusal names nothing of that agent.
     * `kept` says a person paused the holder on this device, which it then keeps however long that takes.
     */
    take(caller: string, device: Target, kept: boolean): void {
        this.refuseHeld(caller, device, kept);
        this.claims.set(deviceKey(device), { caller, usedAt: this.now() });
    }

    /* Refuses while an agent holds the device, for an extension, which operates one without claiming it. */
    assertFree(device: Target, kept: boolean): void {
        this.refuseHeld(null, device, kept);
    }

    /* Counts as use for as long as a step runs, for one that outlasts its call by minutes. */
    touch(caller: string, device: Target): void {
        const key = deviceKey(device);

        if (this.claims.get(key)?.caller === caller) {
            this.claims.set(key, { caller, usedAt: this.now() });
        }
    }

    private refuseHeld(caller: string | null, device: Target, kept: boolean): void {
        const claim = this.claims.get(deviceKey(device));

        if (claim === undefined || claim.caller === caller) {
            return;
        }

        const idle = this.now() - claim.usedAt;

        if (kept || idle < CLAIM_IDLE_MS) {
            throw new CodedError('device-in-use', `Another agent used ${device.name} ${usedAgo(idle)}, and a device takes one agent at a time`, [
                kept
                    ? 'note\tPick another device with device_list: a person holds that agent on this one, so it stays taken until they let it go on'
                    : `note\tPick another device with device_list, or call again later: this one is free once that agent ends or leaves it alone for ${CLAIM_IDLE_MS / 60_000} minutes`
            ]);
        }
    }

    release(caller: string): void {
        for (const [key, claim] of [...this.claims]) {
            if (claim.caller === caller) {
                this.claims.delete(key);
            }
        }
    }
}
