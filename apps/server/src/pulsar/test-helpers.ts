import { peerStatementMessage, signalMessage, type PeerStatement, type SignalEnvelope } from '@ruimte/pulsar';
import { signMessage } from '../auth/keys.ts';
import type { DirectCredential } from './direct-client.ts';

export const OFFER: SignalEnvelope = { connectionId: 'attempt-0001', signal: { kind: 'offer', sdp: 'v=0\r\na=fingerprint:sha-256 AA' } };

/** The fields of a signal frame `from` sends to `to`, signed by `signer` (another key makes the signature wrong). */
export function signedSignal(from: { publicKey: string; privateKey: string }, to: string, envelope: SignalEnvelope, signer = from) {
    return {
        from: from.publicKey,
        envelope,
        signature: signMessage(signer.privateKey, signalMessage(from.publicKey, to, envelope))
    };
}

/** What the address book holding `privateKey` vouches about one machine of an account to another. */
export function signedPeerStatement(privateKey: string, fields: Omit<PeerStatement, 'signature'>): PeerStatement {
    const message = peerStatementMessage(
        fields.machineId,
        fields.machinePublicKey,
        fields.accountId,
        fields.peerPublicKey,
        fields.peerMachineId,
        fields.peerMachinePublicKey,
        fields.nonce,
        fields.issuedAt,
        fields.expiresAt
    );

    return { ...fields, signature: signMessage(privateKey, message) };
}

/** Proves `key` to the machine it pins, with the private half the test holds. */
export function keyCredential(key: { publicKey: string; privateKey: string }, machine: { id: string; publicKey: string }): DirectCredential {
    return {
        kind: 'signer',
        publicKey: key.publicKey,
        sign: (message) => signMessage(key.privateKey, message),
        daemonId: machine.id,
        daemonPublicKey: machine.publicKey
    };
}
