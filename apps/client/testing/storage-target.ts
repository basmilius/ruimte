import type { StorageTarget } from '@/state/other-windows';

/* A page that hears what other pages write, the way `window` does. A null `key` is the storage cleared. */
export function fakeStorageTarget() {
    const listeners = new Set<(event: StorageEvent) => void>();

    return {
        target: {
            addEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.add(listener),
            removeEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.delete(listener)
        } as unknown as StorageTarget,
        write: (key: string | null, newValue: string | null = null) => listeners.forEach((listener) => listener({ key, newValue } as StorageEvent)),
        get size() {
            return listeners.size;
        }
    };
}
