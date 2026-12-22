import { describe, expect, test } from 'bun:test';
import { extensionErrorCodeOf, extensionTerminalStatus, type ExtensionErrorCode } from './extension-results.ts';

describe('the error codes of an extension', () => {
    test.each([
        ['forbidden', 'permission-denied'],
        ['not-connected', 'unavailable'],
        ['answer-timed-out', 'timeout'],
        ['no-launch', 'not-found'],
        ['outside-folder', 'outside-project'],
        ['internal', 'failed'],
        ['confirmation-declined', 'refused'],
        ['limit', 'limit'],
        ['too-large', 'limit'],
        ['canvas-full', 'limit'],
        ['too-many-views', 'limit'],
        ['rev-conflict', 'conflict'],
        ['branch-exists', 'exists']
    ])('read %s as %s', (code, expected) => {
        expect(extensionErrorCodeOf(code)).toBe(expected as ExtensionErrorCode);
    });
});

describe('a terminal as an extension reads it', () => {
    test('rests while only a shell runs in it, and works while its agent does', () => {
        expect(extensionTerminalStatus({ attached: true })).toBe('idle');
        expect(extensionTerminalStatus({ attached: true, agent: null })).toBe('idle');
        expect(extensionTerminalStatus({ attached: true, agent: { live: true, status: 'running' } })).toBe('running');
        expect(extensionTerminalStatus({ attached: true, agent: { live: true, status: 'idle' } })).toBe('idle');
    });

    test('needs you whenever its agent asks, and stopped once the shell ended', () => {
        expect(extensionTerminalStatus({ attached: true, agent: { live: true, status: 'running' } }, true)).toBe('needsYou');
        expect(extensionTerminalStatus({ attached: false, exited: 0 })).toBe('stopped');
        expect(extensionTerminalStatus(undefined)).toBe('stopped');
    });
});
