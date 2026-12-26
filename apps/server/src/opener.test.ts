import { describe, expect, test } from 'bun:test';
import { externalActorId } from '@ruimte/contracts';
import { extensionOpener, isPlaceless, openerOf, peerOpener, routineOpener, voiceOpener, type Opener } from './opener.ts';

/* Each kind, the form older releases stored, and what is written for it now. */
const OPENERS: Array<[Opener, string, string]> = [
    [{ kind: 'node', id: 'chat-1' }, 'chat-1', 'chat-1'],
    [{ kind: 'routine', id: 'nightly' }, 'routine:nightly', routineOpener('nightly')],
    [{ kind: 'voice', sessionId: 'session-1' }, 'voice:session-1', voiceOpener('session-1')],
    [{ kind: 'peer', machineId: 'machine-a', parentId: 'chat-parent' }, 'peer:machine-a:chat-parent', peerOpener('machine-a', 'chat-parent')],
    [{ kind: 'extension', id: 'acme.tool' }, 'extension:acme.tool', extensionOpener('acme.tool')],
    [{ kind: 'external', credentialId: 'cred-1' }, 'external-cred-1', externalActorId('cred-1')]
];

describe('opener', () => {
    test.each(OPENERS)('%j is stored as %s and reads back', (opener, stored, written) => {
        expect(written).toBe(stored);
        expect(openerOf(stored)).toEqual(opener);
    });

    test('a parent id of a peer keeps its own colons', () => {
        expect(openerOf('peer:m1:a:b')).toEqual({ kind: 'peer', machineId: 'm1', parentId: 'a:b' });
    });

    test('a string without a prefix, or a peer lane without a parent, is a node', () => {
        expect(openerOf('0f8c')).toEqual({ kind: 'node', id: '0f8c' });
        expect(openerOf('peer:machine-a')).toEqual({ kind: 'node', id: 'peer:machine-a' });
    });

    test('every kind but a node is placeless', () => {
        expect(OPENERS.filter(([opener]) => isPlaceless(opener)).map(([opener]) => opener.kind)).toEqual(['routine', 'voice', 'peer', 'extension', 'external']);
    });
});
