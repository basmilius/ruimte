import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import {
    SIGNING_PURPOSES,
    accessRequestMessage,
    accessStatementMessage,
    accessStatementV2Message,
    brokerHelloMessage,
    clientAuthMessage,
    clientChannelMessage,
    daemonChallengeMessage,
    daemonChannelMessage,
    deviceLinkStartMessage,
    extensionStoreMessage,
    lanDoorMessage,
    localSecretChannelMessage,
    machineProofMessage,
    machineRegistrationMessage,
    mapsTicketBytes,
    peerAccessRequestMessage,
    peerStatementMessage,
    pushMessage,
    pushRoutingMessage,
    sessionKeyMessage,
    sessionRefreshMessage,
    signalMessage,
    type PushEnvelope,
    type SignalEnvelope
} from './index.ts';

const key = 'A'.repeat(43);
const otherKey = 'B'.repeat(43);
const nonce = 'n'.repeat(22);

const routing = { machineId: 'machine-1', handle: key, id: otherKey, issuedAt: 0, expiresAt: 120_000, collapseId: key };
const alert: PushEnvelope = { ...routing, pushType: 'alert', ephemeralKey: key, nonce: 'n'.repeat(16), ciphertext: 'c'.repeat(22), signature: 's'.repeat(86) };

// Purposes that key a derivation or salt a key instead of opening a signed message.
type DerivationPurpose = 'pushEncryption' | 'mapsTicketSubject' | 'mapsPathKey' | 'mapsPath';

// One call per purpose over the same values, so only the purpose can make two of them differ.
function everyPurpose(): Record<Exclude<keyof typeof SIGNING_PURPOSES, DerivationPurpose>, string> {
    return {
        brokerHello: brokerHelloMessage('machine-1', 'machine', key, nonce),
        signal: signalMessage(key, otherKey, { connectionId: 'machine-1', signal: { kind: 'close', reason: 'done' } }),
        machineRegistration: machineRegistrationMessage('machine-1', 'machine-1', key, 'machine', 0),
        accessRequest: accessRequestMessage('machine-1', key, nonce),
        accessStatement: accessStatementMessage('machine-1', key, nonce, 0, 120_000),
        accessStatementV2: accessStatementV2Message('machine-1', key, 'account-1', otherKey, nonce, 0, 120_000),
        sessionKey: sessionKeyMessage(nonce, key),
        sessionRefresh: sessionRefreshMessage(nonce, 0),
        deviceLinkStart: deviceLinkStartMessage('machine-1', key, 'machine', 0),
        push: pushMessage(alert),
        lanDoor: lanDoorMessage(nonce, 'machine-1', key),
        mapsTicketMac: mapsTicketBytes(key, 3_600_000),
        peerAccessRequest: peerAccessRequestMessage('machine-1', key, 'machine-2', nonce),
        peerStatement: peerStatementMessage('machine-1', key, 'account-1', otherKey, 'machine-2', key, nonce, 0, 600_000),
        pushRouting: pushRoutingMessage(alert),
        extensionStore: extensionStoreMessage('{}'),
        daemonChallenge: daemonChallengeMessage('machine-1', nonce),
        clientAuth: clientAuthMessage('machine-1', nonce, key),
        daemonChannel: daemonChannelMessage('machine-1', nonce, '[]'),
        clientChannel: clientChannelMessage('machine-1', nonce, key, '[]'),
        localChannel: localSecretChannelMessage('machine-1', nonce, '[]'),
        machineProof: machineProofMessage(4210, nonce)
    };
}

describe('signed bytes', () => {
    test('every purpose opens with its own prefix line', () => {
        const messages = everyPurpose();
        for (const [purpose, message] of Object.entries(messages)) {
            expect(message.split('\n')[0]).toBe(SIGNING_PURPOSES[purpose as keyof typeof SIGNING_PURPOSES]);
        }
        expect(new Set(Object.values(messages)).size).toBe(Object.keys(messages).length);
    });

    test('no two prefixes are alike and none starts another, so no message can pass for one of another purpose', () => {
        const prefixes = Object.values(SIGNING_PURPOSES);
        expect(new Set(prefixes).size).toBe(prefixes.length);
        for (const prefix of prefixes) {
            expect(prefix.includes('\n')).toBe(false);
            for (const other of prefixes) {
                expect(prefix === other || !other.startsWith(prefix)).toBe(true);
            }
        }
    });

    test('a signature for one purpose does not verify as another', () => {
        const pair = generateKeyPairSync('ed25519');
        const hello = brokerHelloMessage('broker.example.com', 'machine', key, nonce);
        const signature = sign(null, Buffer.from(hello), pair.privateKey);

        expect(verify(null, Buffer.from(hello), pair.publicKey, signature)).toBe(true);
        expect(verify(null, Buffer.from(brokerHelloMessage('broker.example.com', 'client', key, nonce)), pair.publicKey, signature)).toBe(false);
        expect(verify(null, Buffer.from(brokerHelloMessage('elsewhere.example.com', 'machine', key, nonce)), pair.publicKey, signature)).toBe(false);
        expect(verify(null, Buffer.from(accessRequestMessage('broker.example.com', key, nonce)), pair.publicKey, signature)).toBe(false);
    });

    test('a null field and an empty one sign differently', () => {
        const withNull = signalMessage(key, otherKey, {
            connectionId: 'attempt-1',
            signal: { kind: 'candidate', candidate: '', sdpMid: null, sdpMLineIndex: null }
        });
        const withEmpty = signalMessage(key, otherKey, {
            connectionId: 'attempt-1',
            signal: { kind: 'candidate', candidate: '', sdpMid: '', sdpMLineIndex: null }
        });
        expect(withNull).not.toBe(withEmpty);
    });

    test('a field with a newline in it cannot pass for two fields', () => {
        expect(accessRequestMessage('machine-1', `${key}\n${nonce}`, '')).not.toBe(accessRequestMessage(`machine-1\n${key}`, nonce, ''));
        expect(brokerHelloMessage('a\nb', 'machine', key, nonce).split('\n')).toHaveLength(2);
    });

    test('a live activity without an attention count signs null in its place', () => {
        const activity: PushEnvelope = {
            ...routing,
            pushType: 'liveactivity',
            signature: 's'.repeat(86),
            activity: {
                title: 'Mac',
                phase: 'needs-you',
                startedAt: 1,
                runningCount: 2,
                agents: [{ nodeId: 'n1', target: 'chat', title: 'Review', phase: 'running', startedAt: 3 }]
            }
        };
        expect(pushMessage(activity)).toBe(
            `pulsar-push-v1\n${JSON.stringify(['machine-1', key, otherKey, 0, 120_000, key, 'liveactivity', 'Mac', 'needs-you', 1, 2, null, 1, 'n1', 'chat', 'Review', 'running', 3])}`
        );
    });

    test('an update-only activity signs other bytes, so an address book that drops the field refuses it', () => {
        const activity: PushEnvelope = {
            ...routing,
            pushType: 'liveactivity',
            signature: 's'.repeat(86),
            activity: { title: 'Mac', phase: 'running', startedAt: 1, runningCount: 1, attentionCount: 0 }
        };
        const signed = ['machine-1', key, otherKey, 0, 120_000, key, 'liveactivity', 'Mac', 'running', 1, 1, 0];
        expect(pushMessage(activity)).toBe(`pulsar-push-v1\n${JSON.stringify(signed)}`);
        expect(pushMessage({ ...activity, updateOnly: true })).toBe(`pulsar-push-v1\n${JSON.stringify([...signed, 'update-only'])}`);
    });

    test('an offer signs a v2 statement as it signs a v1 one, so a daemon from before v2 still verifies it', () => {
        const statement = { machineId: 'machine-1', clientPublicKey: key, nonce, issuedAt: 0, expiresAt: 120_000, signature: 's'.repeat(86) };
        const v2 = { ...statement, machinePublicKey: otherKey, accountId: 'account-1', accountSignature: 't'.repeat(86) };
        const offer = (carried: typeof statement): SignalEnvelope => ({
            connectionId: 'attempt-1',
            signal: { kind: 'offer', sdp: 'v=0', access: { statement: carried, label: 'Laptop' } }
        });
        expect(signalMessage(key, otherKey, offer(v2))).toBe(signalMessage(key, otherKey, offer(statement)));
    });

    test('a signature for any purpose does not verify as any other, peer purposes included', () => {
        const pair = generateKeyPairSync('ed25519');
        const messages = Object.entries(everyPurpose());
        for (const [purpose, message] of messages) {
            const signature = sign(null, Buffer.from(message), pair.privateKey);
            for (const [other, otherMessage] of messages) {
                expect(verify(null, Buffer.from(otherMessage), pair.publicKey, signature)).toBe(purpose === other);
            }
        }
    });
});
