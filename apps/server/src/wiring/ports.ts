import type { Clock } from '@adecore/agents/coordination';
import { connectLoopback } from '../ports/port-connect.ts';
import { PortStreams } from '../ports/port-streams.ts';

/* The streams through which the person's own devices open this machine's local servers. */
export interface PortsBundle {
    streams: PortStreams;
}

export function wirePorts(clock: Clock, allowed: () => boolean, deniedPorts: () => readonly number[]): PortsBundle {
    const streams = new PortStreams({
        allowed,
        deniedPorts,
        connect: connectLoopback,
        timers: {
            set: (run, ms) => {
                const timer = clock.setTimeout(run, ms);

                return () => clock.clearTimeout(timer);
            }
        }
    });

    return { streams };
}
