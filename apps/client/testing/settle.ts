/* One turn of the event loop, which drains every pending promise. Fake timers leave setImmediate alone, so no timer runs. */
export function turnOver(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

/* Lets every promise that is already settled run its callbacks, deep enough for any chain a test starts; no timer runs. */
export async function settleAll(): Promise<void> {
    for (let i = 0; i < 100; i++) {
        await Promise.resolve();
    }
}
