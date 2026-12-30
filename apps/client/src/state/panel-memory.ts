import { useSyncExternalStore } from 'react';
import { endpointKey, isOfEndpoint } from '@/state/keys';

interface Kept<T> {
    value: T;
    size: number;
}

interface Forgetful {
    forget(gone: (key: string) => boolean): void;
}

const memories = new Set<Forgetful>();

function projectPrefix(endpointId: string, projectId: string): string {
    return endpointKey(endpointId, `${projectId}\u0000`);
}

/* What a panel shows is about one project on one machine; `what` says which of its folders. */
export function panelKey(endpointId: string, projectId: string, what: string): string {
    return `${projectPrefix(endpointId, projectId)}${what}`;
}

/*
 * What a panel last drew, so opening it again starts from there. Together the values stay within `limit`,
 * counted by `sizeOf`: the longest unwritten go first, and one that is too large by itself is not kept.
 */
export class PanelMemory<T> implements Forgetful {
    private readonly rows = new Map<string, Kept<T>>();
    private readonly listeners = new Set<() => void>();
    private readonly limit: number;
    private readonly sizeOf: (value: T) => number;
    private total = 0;
    private shown: ReadonlyMap<string, T> = new Map();

    constructor(limit: number, sizeOf: (value: T) => number) {
        this.limit = limit;
        this.sizeOf = sizeOf;
        memories.add(this);
    }

    /* Every value by its key, as a new map after each change. */
    get values(): ReadonlyMap<string, T> {
        return this.shown;
    }

    get(key: string): T | undefined {
        return this.rows.get(key)?.value;
    }

    put(key: string, value: T): void {
        const size = this.sizeOf(value);
        this.drop(key);

        if (size <= this.limit) {
            this.rows.set(key, { value, size });
            this.total += size;
        }

        for (const oldest of this.rows.keys()) {
            if (this.total <= this.limit) {
                break;
            }

            this.drop(oldest);
        }

        this.notify();
    }

    forget(gone: (key: string) => boolean): void {
        const dropped = [...this.rows.keys()].filter(gone);

        if (dropped.length === 0) {
            return;
        }

        for (const key of dropped) {
            this.drop(key);
        }

        this.notify();
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);

        return () => {
            this.listeners.delete(listener);
        };
    }

    private drop(key: string): void {
        this.total -= this.rows.get(key)?.size ?? 0;
        this.rows.delete(key);
    }

    private notify(): void {
        this.shown = new Map([...this.rows].map(([key, row]) => [key, row.value]));

        for (const listener of [...this.listeners]) {
            listener();
        }
    }
}

export function useRemembered<T>(memory: PanelMemory<T>): ReadonlyMap<string, T> {
    return useSyncExternalStore(
        (listener) => memory.subscribe(listener),
        () => memory.values
    );
}

export function forgetProjectPanels(endpointId: string, projectId: string): void {
    const prefix = projectPrefix(endpointId, projectId);

    for (const memory of memories) {
        memory.forget((key) => key.startsWith(prefix));
    }
}

export function forgetMachinePanels(endpointId: string): void {
    for (const memory of memories) {
        memory.forget((key) => isOfEndpoint(key, endpointId));
    }
}
