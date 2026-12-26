import { afterEach, describe, expect, test } from 'bun:test';
import { memoryStorage } from '../../testing/memory-storage';
import { readMode, usePatchView } from './patch-view.ts';

describe('how patch files open on this client', () => {
    const previousStorage = globalThis.localStorage;
    const items = new Map<string, string>();

    function stubStorage(): void {
        globalThis.localStorage = memoryStorage(items) as unknown as Storage;
    }

    afterEach(() => {
        globalThis.localStorage = previousStorage;
        items.clear();
        usePatchView.setState({ mode: 'patch' });
    });

    test('the choice is kept for the next page and can be undone', () => {
        stubStorage();
        usePatchView.getState().setMode('text');
        expect(usePatchView.getState().mode).toBe('text');
        expect(readMode()).toBe('text');
        usePatchView.getState().setMode('patch');
        expect(readMode()).toBe('patch');
    });
});
