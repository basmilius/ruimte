import { describe, expect, test } from 'bun:test';
import { MACHINE_ARGUMENT, modeFromArgv } from './machine-argument';

describe('modeFromArgv', () => {
    test('reads the mode the main process passed, and a missing or unknown mode as local', () => {
        expect(modeFromArgv(['electron', `${MACHINE_ARGUMENT}none`])).toBe('none');
        expect(modeFromArgv(['electron'])).toBe('local');
        expect(modeFromArgv([`${MACHINE_ARGUMENT}maybe`])).toBe('local');
    });
});
