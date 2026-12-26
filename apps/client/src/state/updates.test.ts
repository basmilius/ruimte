import { afterEach, describe, expect, test } from 'bun:test';
import { LONG_MS } from '@adecore/ui';
import type { UpdateState } from '@/desktop/bridge';
import { useReleaseNotes } from '@/state/release-notes';
import { useToasts } from '@/state/toasts';
import { describeUpdate, hasUpdate, noteVersionChange, seenVersionChange } from '@/state/updates';

describe('seenVersionChange', () => {
    test.each([
        [null, '0.0.9', 'first'],
        ['garbage', '0.0.9', 'first'],
        ['0.0.9', '0.0.10', 'updated'],
        ['0.0.9', '0.0.9', 'same'],
        ['0.0.9', '0.0.8', 'older']
    ] as const)('from %s to %s is %s', (seen, current, expected) => {
        expect(seenVersionChange(seen, current)).toBe(expected);
    });
});

describe('noteVersionChange', () => {
    const storageWith = (entries: Record<string, string>) => {
        const map = new Map(Object.entries(entries));
        return { map, storage: { getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => void map.set(key, value) } };
    };

    afterEach(() => {
        for (const toast of useToasts.getState().toasts) {
            useToasts.getState().dismiss(toast.id);
        }
        useReleaseNotes.setState({ previousSeen: null });
    });

    test('shows one toast after an update, and none on the next start', () => {
        const { map, storage } = storageWith({ 'ruimte.seenVersion': '0.0.7' });
        expect(noteVersionChange('0.0.9', storage)).toBe('updated');
        expect(map.get('ruimte.seenVersion')).toBe('0.0.9');
        expect(useToasts.getState().toasts.map((toast) => [toast.title, toast.lifetime])).toEqual([['Updated to version 0.0.9', LONG_MS]]);
        expect(useReleaseNotes.getState().previousSeen).toBe('0.0.7');
        expect(noteVersionChange('0.0.9', storage)).toBe('same');
        expect(useToasts.getState().toasts).toHaveLength(1);
    });

    test('remembers a fresh install and a downgrade without a toast', () => {
        const fresh = storageWith({});
        expect(noteVersionChange('0.0.9', fresh.storage)).toBe('first');
        expect(fresh.map.get('ruimte.seenVersion')).toBe('0.0.9');
        const downgrade = storageWith({ 'ruimte.seenVersion': '0.0.9' });
        expect(noteVersionChange('0.0.8', downgrade.storage)).toBe('older');
        expect(downgrade.map.get('ruimte.seenVersion')).toBe('0.0.8');
        expect(useToasts.getState().toasts).toEqual([]);
    });

    test('shows no toast when the storage refuses the new version, which would bring it back on every start', () => {
        const { storage } = storageWith({ 'ruimte.seenVersion': '0.0.7' });

        const refusing = {
            ...storage,
            setItem: () => {
                throw new Error('full');
            }
        };

        expect(noteVersionChange('0.0.9', refusing)).toBe('updated');
        expect(useToasts.getState().toasts).toEqual([]);
    });
});

function state(patch: Partial<UpdateState>): UpdateState {
    return { status: 'idle', currentVersion: '1.0.0', ...patch };
}

describe('hasUpdate', () => {
    test('is true only while there is something to do about a new version', () => {
        for (const status of ['available', 'downloading', 'ready'] as const) {
            expect(hasUpdate(state({ status }))).toBe(true);
        }
        for (const status of ['idle', 'checking', 'error'] as const) {
            expect(hasUpdate(state({ status }))).toBe(false);
        }
    });
});

describe('describeUpdate', () => {
    test('rounds the progress it reports', () => {
        expect(describeUpdate(state({ status: 'downloading', version: '1.2.0', percent: 41.6 })).detail).toBe('42%');
    });

    test('carries the reason a check failed, and says so when there is none', () => {
        expect(describeUpdate(state({ status: 'error', error: 'net::ERR_INTERNET_DISCONNECTED' })).detail).toBe('net::ERR_INTERNET_DISCONNECTED');
        expect(describeUpdate(state({ status: 'error' })).detail).toBe('No reason given.');
        expect(describeUpdate(state({ status: 'error', error: '404 Not Found', errorCode: 'no-feed' })).detail).toBe('No published release found.');
    });
});
