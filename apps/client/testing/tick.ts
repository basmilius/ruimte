import { jest } from 'bun:test';

// Fake timers leave setImmediate alone. Each step runs the timers due in that millisecond, then every promise they started.
export async function tick(ms = 5): Promise<void> {
    for (let i = 0; i < ms; i++) {
        jest.advanceTimersByTime(1);
        await new Promise((resolve) => setImmediate(resolve));
    }
}
