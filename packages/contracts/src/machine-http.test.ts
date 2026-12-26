import { describe, expect, test } from 'bun:test';
import { isLocalProof, localProofOf, machineWorkOf } from './machine-http.ts';

describe('machineWorkOf', () => {
    test('reads the counts and nothing else', () => {
        expect(machineWorkOf({ terminals: 1, agents: 2 })).toEqual({ terminals: 1, agents: 2 });
        expect(machineWorkOf({ terminals: -1, agents: 2 })).toBeNull();
        expect(machineWorkOf('Not found')).toBeNull();
    });
});

describe('localProofOf', () => {
    test('is the HMAC of the port and the nonce under the secret, so only a holder of the secret on that port can make it', async () => {
        const proof = await localProofOf('the-secret', 4210, 'nonce-of-the-shell');
        expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(await localProofOf('the-secret', 4210, 'nonce-of-the-shell')).toBe(proof);
        expect(proof).toBe('reh8IrOqRUz1pMPEoxQbB8SDG0rkGl1WHXmxVyY7ySs');
        expect(await localProofOf('another-secret', 4210, 'nonce-of-the-shell')).not.toBe(proof);
        expect(await localProofOf('the-secret', 4300, 'nonce-of-the-shell')).not.toBe(proof);
        expect(await localProofOf('the-secret', 4210, 'another-nonce')).not.toBe(proof);
    });

    test('a reply proves the secret only when it carries that HMAC', async () => {
        const proof = await localProofOf('the-secret', 4210, 'nonce-of-the-shell');
        expect(await isLocalProof({ proof }, 'the-secret', 4210, 'nonce-of-the-shell')).toBe(true);
        expect(await isLocalProof({ proof }, 'the-secret', 4211, 'nonce-of-the-shell')).toBe(false);
        expect(await isLocalProof({ proof: 'made-up' }, 'the-secret', 4210, 'nonce-of-the-shell')).toBe(false);
        expect(await isLocalProof('Not found', 'the-secret', 4210, 'nonce-of-the-shell')).toBe(false);
    });
});
