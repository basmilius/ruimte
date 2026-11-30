import { describe, expect, test } from 'bun:test';
import {
    ACCESS_STATEMENT_LIFETIME_MS,
    APP_REDIRECT_SCHEME_URI,
    isAppRedirectUri,
    AccessStatementSchema,
    PEER_STATEMENT_LIFETIME_MS,
    PeerStatementSchema,
    BrokerPeerFrameSchema,
    BrokerServerFrameSchema,
    RegisterMachinePayloadSchema,
    SignalEnvelopeSchema,
    accountConfirmationName,
    confirmsAccountDeletion,
    type AccessStatement,
    type Account
} from './index.ts';

const key = 'A'.repeat(43);
const otherKey = 'B'.repeat(43);
const signature = 's'.repeat(86);
const nonce = 'n'.repeat(22);
const envelope = { connectionId: 'attempt-1', signal: { kind: 'offer' as const, sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n' } };

// Through JSON and back, the way a frame really travels.
function roundTrip<T>(schema: { parse(value: unknown): T }, value: T): T {
    return schema.parse(JSON.parse(JSON.stringify(value)));
}

describe('broker frames', () => {
    test('refuses a key that is not 32 bytes of base64url', () => {
        expect(BrokerPeerFrameSchema.safeParse({ type: 'hello', role: 'machine', publicKey: 'A'.repeat(44) }).success).toBe(false);
        expect(BrokerPeerFrameSchema.safeParse({ type: 'hello', role: 'machine', publicKey: `${'A'.repeat(42)}=` }).success).toBe(false);
        expect(BrokerPeerFrameSchema.safeParse({ type: 'hello', role: 'machine', publicKey: `${'A'.repeat(42)}+` }).success).toBe(false);
    });

    test('refuses a relay without a signature or with a short nonce in the challenge', () => {
        expect(BrokerPeerFrameSchema.safeParse({ type: 'relay', id: 'r1', to: otherKey, envelope }).success).toBe(false);
        expect(BrokerServerFrameSchema.safeParse({ type: 'challenge', broker: 'broker.example.com', nonce: 'short' }).success).toBe(false);
    });

    test('refuses an ice answer with a URL that is no ICE server', () => {
        expect(BrokerServerFrameSchema.safeParse({ type: 'ice', id: 'ice-1', servers: [{ urls: 'https://turn.example.com' }], expiresAt: null }).success).toBe(
            false
        );
    });
});

describe('signaling', () => {
    test('refuses an empty SDP, an unknown kind and a connection id with a slash in it', () => {
        expect(SignalEnvelopeSchema.safeParse({ connectionId: 'attempt-1', signal: { kind: 'offer', sdp: '' } }).success).toBe(false);
        expect(SignalEnvelopeSchema.safeParse({ connectionId: 'attempt-1', signal: { kind: 'renegotiate', sdp: 'v=0' } }).success).toBe(false);
        expect(SignalEnvelopeSchema.safeParse({ connectionId: 'attempt/1', signal: { kind: 'close', reason: 'done' } }).success).toBe(false);
    });

    test('refuses an offer whose statement lasts too long or whose label is empty', () => {
        const statement = { machineId: 'machine-1', clientPublicKey: key, nonce, issuedAt: 0, expiresAt: ACCESS_STATEMENT_LIFETIME_MS, signature };
        const offer = (access: unknown) => ({ connectionId: 'attempt-1', signal: { kind: 'offer', sdp: 'v=0', access } });
        expect(SignalEnvelopeSchema.safeParse(offer({ statement, label: 'Laptop' })).success).toBe(true);
        expect(
            SignalEnvelopeSchema.safeParse(offer({ statement: { ...statement, expiresAt: ACCESS_STATEMENT_LIFETIME_MS + 1 }, label: 'Laptop' })).success
        ).toBe(false);
        expect(SignalEnvelopeSchema.safeParse(offer({ statement, label: '' })).success).toBe(false);
    });
});

describe('address book', () => {
    const statement: AccessStatement = {
        machineId: 'machine-1',
        clientPublicKey: key,
        nonce,
        issuedAt: 1_800_000_000_000,
        expiresAt: 1_800_000_000_000 + ACCESS_STATEMENT_LIFETIME_MS,
        signature
    };

    test('a statement keeps the machine key, the account and the v2 signature through a signal, and one without them still parses', () => {
        const v2 = { ...statement, machinePublicKey: otherKey, accountId: 'account-1', accountSignature: signature };
        expect(roundTrip(AccessStatementSchema, statement)).toEqual(statement);
        expect(roundTrip(AccessStatementSchema, v2)).toEqual(v2);
        const offer = { connectionId: 'attempt-1', signal: { kind: 'offer', sdp: 'v=0', access: { statement: v2, label: 'Laptop' } } };
        expect(roundTrip(SignalEnvelopeSchema, offer as never)).toEqual(offer as never);
        expect(AccessStatementSchema.safeParse({ ...v2, machinePublicKey: 'not-a-key' }).success).toBe(false);
    });

    test('deleting an account takes its name, else its login, else the fixed word, typed in any case', () => {
        const named: Account = { id: 'account-1', provider: 'github', login: 'ada', displayName: 'Ada  Lovelace' };
        const apple: Account = { id: 'account-2', provider: 'apple', login: null, displayName: null };
        expect(accountConfirmationName(named)).toBe('Ada  Lovelace');
        expect(confirmsAccountDeletion(named, ' ada lovelace ')).toBe(true);
        expect(confirmsAccountDeletion(named, 'ada')).toBe(false);
        expect(accountConfirmationName({ ...named, displayName: null })).toBe('ada');
        expect(accountConfirmationName(apple)).toBe('DELETE');
        expect(confirmsAccountDeletion(apple, 'delete')).toBe(true);
        expect(confirmsAccountDeletion(apple, 'Apple')).toBe(false);
        expect(confirmsAccountDeletion({ ...named, displayName: ' ' }, ' ')).toBe(false);
    });

    test('refuses a statement that is valid for longer than two minutes, or expires before it is issued', () => {
        expect(AccessStatementSchema.safeParse({ ...statement, expiresAt: statement.issuedAt + ACCESS_STATEMENT_LIFETIME_MS + 1 }).success).toBe(false);
        expect(AccessStatementSchema.safeParse({ ...statement, expiresAt: statement.issuedAt }).success).toBe(false);
    });

    test('a broker URL is a ws or wss URL, and a registration from before the broker still parses', () => {
        const registration = { id: 'machine-1', name: 'Studio', icon: null, publicKey: key, issuedAt: 0, signature };
        expect(RegisterMachinePayloadSchema.safeParse(registration).success).toBe(true);
        expect(RegisterMachinePayloadSchema.safeParse({ ...registration, brokerUrl: 'https://broker.ruimte.app' }).success).toBe(false);
        expect(RegisterMachinePayloadSchema.safeParse({ ...registration, brokerUrl: 'ws://127.0.0.1:4420' }).success).toBe(true);
    });

    test('a login comes back only to the custom scheme, a loopback listener, the web client or the dev origin', () => {
        expect(isAppRedirectUri(APP_REDIRECT_SCHEME_URI)).toBe(true);
        expect(isAppRedirectUri('http://127.0.0.1:53682/pulsar/callback')).toBe(true);
        expect(isAppRedirectUri('http://[::1]:53682/pulsar/callback')).toBe(true);
        expect(isAppRedirectUri('https://station.ruimte.app/pulsar/callback')).toBe(true);
        expect(isAppRedirectUri('http://localhost:4212/pulsar/callback')).toBe(true);
        for (const refused of [
            'https://station.ruimte.app/pulsar/callback/',
            'https://station.ruimte.app/pulsar/callback?next=evil',
            'https://station.ruimte.app/pulsar/callback#x',
            'https://station.ruimte.app/',
            'http://station.ruimte.app/pulsar/callback',
            'https://station.ruimte.app:444/pulsar/callback',
            'https://station.ruimte.app.evil.example/pulsar/callback',
            'https://evil.example/station.ruimte.app/pulsar/callback',
            'http://localhost:5174/pulsar/callback',
            'ruimte://pulsar/callback?x=1',
            'http://127.0.0.1/pulsar/callback',
            'http://localhost:53682/pulsar/callback',
            'https://127.0.0.1:53682/pulsar/callback',
            'http://127.0.0.1:53682/pulsar/callback?next=evil',
            'http://127.0.0.1:53682/pulsar/callback/',
            'http://user@127.0.0.1:53682/pulsar/callback',
            'https://example.com/pulsar/callback'
        ]) {
            expect(isAppRedirectUri(refused)).toBe(false);
        }
    });
});

describe('peer statements', () => {
    const peerStatement = {
        machineId: 'machine-1',
        machinePublicKey: key,
        accountId: 'account-1',
        peerPublicKey: otherKey,
        peerMachineId: 'machine-2',
        peerMachinePublicKey: key,
        nonce,
        issuedAt: 1_800_000_000_000,
        expiresAt: 1_800_000_000_000 + PEER_STATEMENT_LIFETIME_MS,
        signature
    };

    test('a peer statement lasts ten minutes at most, and expires after it is issued', () => {
        expect(PeerStatementSchema.safeParse({ ...peerStatement, expiresAt: peerStatement.issuedAt + PEER_STATEMENT_LIFETIME_MS + 1 }).success).toBe(false);
        expect(PeerStatementSchema.safeParse({ ...peerStatement, expiresAt: peerStatement.issuedAt }).success).toBe(false);
    });

    test('an offer carries a client statement or a peer one, and a client statement is not read as a peer one', () => {
        const client = { machineId: 'machine-1', clientPublicKey: key, nonce, issuedAt: 0, expiresAt: ACCESS_STATEMENT_LIFETIME_MS, signature };
        const offer = (access: unknown) => ({ connectionId: 'attempt-1', signal: { kind: 'offer', sdp: 'v=0', access } });
        expect(SignalEnvelopeSchema.safeParse(offer({ peer: peerStatement, label: 'Laptop' })).success).toBe(true);
        expect(SignalEnvelopeSchema.safeParse(offer({ peer: client, label: 'Laptop' })).success).toBe(false);
        expect(SignalEnvelopeSchema.safeParse(offer({ statement: peerStatement, label: 'Laptop' })).success).toBe(false);
        const both = SignalEnvelopeSchema.parse(offer({ statement: client, peer: peerStatement, label: 'Laptop' }));
        expect(both.signal.kind === 'offer' && both.signal.access && 'peer' in both.signal.access).toBe(false);
    });
});
