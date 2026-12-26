import type { Transport } from '../transport-api/transport';
import { ActiveTransport, type ActiveSource } from './active-transport';

/*
 * One transport per machine that stays the same object while the pool opens, closes and opens its
 * link again, and never opens one itself. The clients of a workspace are built on it, so a machine
 * nobody uses can close without anything having to be rebuilt when it opens again.
 */
export class MachineTransports {
    private readonly source: ActiveSource;
    private readonly byId = new Map<string, Transport>();

    constructor(source: ActiveSource) {
        this.source = source;
    }

    of(endpointId: string): Transport {
        const existing = this.byId.get(endpointId);
        if (existing) {
            return existing;
        }
        const transport = new ActiveTransport({
            source: this.source,
            activeId: () => endpointId,
            subscribeActive: () => () => undefined
        });
        this.byId.set(endpointId, transport);
        return transport;
    }
}
