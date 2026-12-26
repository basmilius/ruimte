import type { Transport } from '@/transport-api/transport';
import type { WatchablePool } from '@/transport/pool-watch';

/* The links of a client in memory, which a test puts in and drops the way the pool gains and loses them. */
export class FakePool implements WatchablePool {
    private readonly links: Map<string, Transport>;
    private readonly listeners = new Set<() => void>();

    constructor(links: Record<string, Transport> = {}) {
        this.links = new Map(Object.entries(links));
    }

    put(endpointId: string, link: Transport): void {
        this.links.set(endpointId, link);
        this.announce();
    }

    drop(endpointId: string): void {
        this.links.delete(endpointId);
        this.announce();
    }

    ids(): string[] {
        return [...this.links.keys()];
    }

    peek(endpointId: string): Transport | null {
        return this.links.get(endpointId) ?? null;
    }

    subscribe(handler: () => void): () => void {
        this.listeners.add(handler);

        return () => {
            this.listeners.delete(handler);
        };
    }

    private announce(): void {
        for (const listener of this.listeners) {
            listener();
        }
    }
}
