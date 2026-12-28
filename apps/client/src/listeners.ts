export interface Listeners {
    /* Answers the function that takes the listener away again, as `useSyncExternalStore` wants it. */
    subscribe(listener: () => void): () => void;
    notify(): void;
}

/* Who hears that something outside React changed. */
export function createListeners(): Listeners {
    const listeners = new Set<() => void>();

    return {
        subscribe(listener) {
            listeners.add(listener);

            return () => {
                listeners.delete(listener);
            };
        },
        notify() {
            // Over a copy, since a listener may leave or join while it is told.
            for (const listener of [...listeners]) {
                listener();
            }
        }
    };
}
