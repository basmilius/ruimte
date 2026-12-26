import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import type { SignalEnvelope } from '@ruimte/pulsar';

export interface TestKey {
    publicKey: string;
    privateKey: KeyObject;
}

export function newKey(): TestKey {
    const pair = generateKeyPairSync('ed25519');

    return { publicKey: (pair.publicKey.export({ format: 'jwk' }) as { x: string }).x, privateKey: pair.privateKey };
}

export function signWith(key: TestKey, message: string): string {
    return sign(null, Buffer.from(message), key.privateKey).toString('base64url');
}

export const offer: SignalEnvelope = { connectionId: 'attempt-0001', signal: { kind: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA' } };
export const answer: SignalEnvelope = { connectionId: 'attempt-0001', signal: { kind: 'answer', sdp: 'v=0\r\na=fingerprint:sha-256 BB' } };
