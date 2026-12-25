import { readlinkSync } from 'node:fs';

const ZONE_FILE = '/etc/localtime';

/*
 * The time zone this machine is in now. `Intl` keeps the zone the process started in, so a daemon that
 * outlives a flight reads the link the system repoints. A `TZ` of the process, or a system without the
 * link, leaves it to `Intl`.
 */
export function machineTimeZone(env: string | undefined = process.env.TZ, zoneFile: string = ZONE_FILE): string {
    const started = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

    if (env !== undefined && env !== '') {
        return started;
    }

    try {
        const zone = /zoneinfo\/(.+)$/.exec(readlinkSync(zoneFile))?.[1];

        // Throws on a name no zone has.
        return zone === undefined ? started : new Intl.DateTimeFormat('en-US', { timeZone: zone }).resolvedOptions().timeZone;
    } catch {
        return started;
    }
}
