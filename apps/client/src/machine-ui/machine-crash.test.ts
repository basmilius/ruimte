import { describe, expect, test } from 'bun:test';
import { LONG_MS } from '@adecore/ui';
import { machineCrashToast } from './machine-crash';

describe('machineCrashToast', () => {
    test('says once that the machine stopped and starts again, and nothing while it never ended', () => {
        expect(machineCrashToast(null, null)).toBeNull();
        expect(machineCrashToast(null, { total: 1, restarting: true })).toEqual({
            id: 'machine-crash',
            kind: 'error',
            title: 'Machine stopped unexpectedly',
            description: 'Ruimte is starting it again. What was running has stopped.',
            lifetime: LONG_MS
        });
        expect(machineCrashToast({ total: 1, restarting: true }, { total: 1, restarting: true })).toBeNull();
        expect(machineCrashToast({ total: 1, restarting: true }, { total: 2, restarting: true })).not.toBeNull();
    });

    test('stays up once the app gave up on it', () => {
        const toast = machineCrashToast({ total: 5, restarting: true }, { total: 6, restarting: false });
        expect(toast?.description).toContain('Quit Ruimte and open it again');
        expect(toast?.persist).toBe(true);
    });
});
