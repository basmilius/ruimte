import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { ConnectionState } from '@/transport-api/transport';
import { DropGrace } from './drop-grace';

type Link = Pick<ConnectionState, 'status' | 'attempts'>;

/* A link by hand: its status moves only when a test says so. */
function harness() {
    let link: Link = { status: 'open', attempts: 0 };
    const statusListeners = new Set<() => void>();
    const grace = new DropGrace({
        connection: () => link,
        subscribe: (_endpointId, onChange) => {
            statusListeners.add(onChange);
            return () => statusListeners.delete(onChange);
        }
    });
    return {
        grace,
        set(next: Link): void {
            link = next;
            for (const listener of [...statusListeners]) {
                listener();
            }
        },
        statusListeners: () => statusListeners.size
    };
}

beforeEach(() => {
    jest.useFakeTimers();
});

afterEach(() => {
    jest.useRealTimers();
});

describe('a dropped link past its grace', () => {
    test('is overdue only once it stayed down the whole grace', () => {
        const link = harness();
        let changes = 0;
        link.grace.watch('local', () => {
            changes += 1;
        });
        link.set({ status: 'closed', attempts: 1 });
        jest.advanceTimersByTime(2_999);
        expect(link.grace.overdue('local')).toBe(false);
        jest.advanceTimersByTime(1);
        expect(link.grace.overdue('local')).toBe(true);
        expect(changes).toBe(1);
    });

    test('is never overdue when the link came back within the grace, and the next drop starts a grace of its own', () => {
        const link = harness();
        link.grace.watch('local', () => undefined);
        link.set({ status: 'closed', attempts: 1 });
        jest.advanceTimersByTime(400);
        link.set({ status: 'connecting', attempts: 1 });
        link.set({ status: 'open', attempts: 0 });
        expect(jest.getTimerCount()).toBe(0);
        jest.advanceTimersByTime(5_000);
        expect(link.grace.overdue('local')).toBe(false);
        link.set({ status: 'closed', attempts: 1 });
        jest.advanceTimersByTime(2_000);
        expect(link.grace.overdue('local')).toBe(false);
    });

    test('keeps one grace across the tries of one drop, and clears once the link is open', () => {
        const link = harness();
        let changes = 0;
        link.grace.watch('local', () => {
            changes += 1;
        });
        link.set({ status: 'closed', attempts: 1 });
        jest.advanceTimersByTime(1_000);
        link.set({ status: 'connecting', attempts: 1 });
        jest.advanceTimersByTime(1_000);
        link.set({ status: 'closed', attempts: 2 });
        jest.advanceTimersByTime(1_000);
        expect(link.grace.overdue('local')).toBe(true);
        link.set({ status: 'open', attempts: 0 });
        expect(link.grace.overdue('local')).toBe(false);
        expect(changes).toBe(2);
    });

    test('says nothing of a link that is opening for the first time', () => {
        const link = harness();
        link.grace.watch('local', () => undefined);
        link.set({ status: 'connecting', attempts: 0 });
        jest.advanceTimersByTime(10_000);
        expect(link.grace.overdue('local')).toBe(false);
    });

    test('lets go of the link and its timer once the last watcher is gone', () => {
        const link = harness();
        const stopFirst = link.grace.watch('local', () => undefined);
        const stopSecond = link.grace.watch('local', () => undefined);
        expect(link.statusListeners()).toBe(1);
        link.set({ status: 'closed', attempts: 1 });
        stopFirst();
        expect(jest.getTimerCount()).toBe(1);
        stopSecond();
        expect(jest.getTimerCount()).toBe(0);
        expect(link.statusListeners()).toBe(0);
        expect(link.grace.overdue('local')).toBe(false);
    });
});
