import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { startSharedStorage } from '@/shared-storage';
import { LAST_SEEN_STORAGE_KEY, useLastSeen } from '@/state/last-seen';
import { useViewPins, VIEW_PINS_STORAGE_KEY } from '@/state/view-pins';

describe('a key two windows write', () => {
    const items = new Map<string, string>();
    const listeners = new Set<(event: StorageEvent) => void>();
    const previousStorage = globalThis.localStorage;
    let stop: () => void;

    const otherWindowWrites = (key: string, value: unknown): void => {
        items.set(key, JSON.stringify(value));
        listeners.forEach((listener) => listener({ key } as StorageEvent));
    };

    const stored = (key: string): unknown => JSON.parse(items.get(key)!);

    beforeEach(() => {
        items.clear();
        globalThis.localStorage = {
            getItem: (key: string) => items.get(key) ?? null,
            setItem: (key: string, value: string) => items.set(key, value)
        } as unknown as Storage;
        useLastSeen.setState({ byEndpoint: {} });
        useViewPins.setState({ pins: {} });
        stop = startSharedStorage({
            addEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.add(listener),
            removeEventListener: (_type: string, listener: (event: StorageEvent) => void) => void listeners.delete(listener)
        } as unknown as Window);
    });

    afterEach(() => {
        stop();
        globalThis.localStorage = previousStorage;
        useLastSeen.setState({ byEndpoint: {} });
        useViewPins.setState({ pins: {} });
    });

    test('keeps the pins of the project in the other window', () => {
        otherWindowWrites(VIEW_PINS_STORAGE_KEY, { p1: ['v1'] });
        useViewPins.getState().setPinned('p2', 'v2', true);
        expect(stored(VIEW_PINS_STORAGE_KEY)).toEqual({ p1: ['v1'], p2: ['v2'] });
    });

    test('keeps when the other window last had a machine, and forgets one it forgot', () => {
        useLastSeen.getState().see('studio', 1_000);
        otherWindowWrites(LAST_SEEN_STORAGE_KEY, { studio: 5_000, laptop: 2_000 });
        useLastSeen.getState().see('attic', 6_000);
        expect(stored(LAST_SEEN_STORAGE_KEY)).toEqual({ studio: 5_000, laptop: 2_000, attic: 6_000 });

        otherWindowWrites(LAST_SEEN_STORAGE_KEY, { studio: 5_000, attic: 6_000 });
        useLastSeen.getState().see('attic', 7_000);
        expect(stored(LAST_SEEN_STORAGE_KEY)).toEqual({ studio: 5_000, attic: 7_000 });
    });
});
