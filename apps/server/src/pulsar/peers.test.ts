import { describe, expect, test } from 'bun:test';
import type { IceServer, SignalEnvelope } from '@ruimte/pulsar';
import type { RTCPeerConnection } from 'werift';
import { turnOver } from '../testing/settle.ts';
import { DirectPeers } from './peers.ts';

/* Just enough of werift's peer connection for an offer to be tried and to fail before any network is touched. */
class FakePeer {
    readonly configuration: unknown;
    closed = false;

    constructor(configuration: unknown) {
        this.configuration = configuration;
    }

    readonly connectionStateChange = { subscribe: () => ({ unSubscribe: () => undefined }) };
    readonly iceConnectionStateChange = { subscribe: () => ({ unSubscribe: () => undefined }) };
    readonly onDataChannel = { subscribe: () => ({ unSubscribe: () => undefined }) };

    async setRemoteDescription(): Promise<void> {
        throw new Error('no network in a unit test');
    }

    async close(): Promise<void> {
        this.closed = true;
    }
}

describe('DirectPeers', () => {
    test('asks for the ICE servers on every offer, so an attempt gets the credentials that are current then', async () => {
        const peersMade: FakePeer[] = [];
        const lines: string[] = [];
        let servers: IceServer[] = [{ urls: 'stun:stun.example.com:3478' }];
        const peers = new DirectPeers({
            iceServers: () => servers,
            portRange: [43100, 43199],
            hostAddresses: [],
            ipv6Routes: async () => null,
            authenticate: async () => null,
            open: () => undefined,
            log: { log: (line: string) => lines.push(line), warn: () => undefined },
            createPeer: (configuration) => {
                const peer = new FakePeer(configuration);
                peersMade.push(peer);
                return peer as unknown as RTCPeerConnection;
            }
        });
        const replies: SignalEnvelope[] = [];
        peers.receive({ connectionId: 'attempt-1', signal: { kind: 'offer', sdp: 'v=0' } }, (reply) => replies.push(reply));
        await turnOver();
        servers = [{ urls: 'stun:stun.example.com:3478' }, { urls: 'turn:turn.example.com:3478?transport=udp', username: '2:m-x', credential: 'fresh' }];
        peers.receive({ connectionId: 'attempt-2', signal: { kind: 'offer', sdp: 'v=0' } }, (reply) => replies.push(reply));
        await turnOver();

        expect(peersMade.map((peer) => (peer.configuration as { iceServers: IceServer[] }).iceServers)).toEqual([
            [{ urls: 'stun:stun.example.com:3478' }],
            [{ urls: 'stun:stun.example.com:3478' }, { urls: 'turn:turn.example.com:3478?transport=udp', username: '2:m-x', credential: 'fresh' }]
        ]);
        expect((peersMade[0]!.configuration as { icePortRange: unknown }).icePortRange).toEqual([43100, 43199]);
        expect(peersMade[0]!.configuration).toMatchObject({ iceUseDefaultStunServer: false });
        // Both failed before any network, and each says so to its own client.
        expect(replies).toEqual([
            { connectionId: 'attempt-1', signal: { kind: 'close', reason: 'failed' } },
            { connectionId: 'attempt-2', signal: { kind: 'close', reason: 'failed' } }
        ]);
        expect(lines.at(-1)).toEndWith('ended: answering failed (0 alive)');
        expect(peersMade.every((peer) => peer.closed)).toBe(true);
    });

    test('offers the chosen IPv6 routes beside the configured addresses, and leaves the choice to ICE without one', async () => {
        const configurations: unknown[] = [];
        const chosen: Array<string[] | null> = [['2001:db8:1:1::7'], null];
        const peers = new DirectPeers({
            iceServers: () => [],
            portRange: null,
            hostAddresses: ['203.0.113.9'],
            ipv6Routes: async () => chosen.shift() ?? null,
            authenticate: async () => null,
            open: () => undefined,
            log: { log: () => undefined, warn: () => undefined },
            createPeer: (configuration) => {
                configurations.push(configuration);
                return new FakePeer(configuration) as unknown as RTCPeerConnection;
            }
        });
        peers.receive({ connectionId: 'attempt-4', signal: { kind: 'offer', sdp: 'v=0' } }, () => undefined);
        await turnOver();
        peers.receive({ connectionId: 'attempt-5', signal: { kind: 'offer', sdp: 'v=0' } }, () => undefined);
        await turnOver();

        expect(configurations).toMatchObject([
            { iceUseIpv6: false, iceAdditionalHostAddresses: ['203.0.113.9', '2001:db8:1:1::7'] },
            { iceUseIpv6: true, iceAdditionalHostAddresses: ['203.0.113.9'] }
        ]);
    });

    test('an offer that throws before its attempt exists is logged, not left to end the daemon', async () => {
        const warnings: string[] = [];
        const peers = new DirectPeers({
            iceServers: () => {
                throw new Error('the broker switch broke');
            },
            portRange: null,
            hostAddresses: [],
            ipv6Routes: async () => null,
            authenticate: async () => null,
            open: () => undefined,
            log: { log: () => undefined, warn: (...parts: unknown[]) => warnings.push(parts.join(' ')) },
            createPeer: (configuration) => new FakePeer(configuration) as unknown as RTCPeerConnection
        });
        peers.receive({ connectionId: 'attempt-3', signal: { kind: 'offer', sdp: 'v=0' } }, () => undefined);
        await turnOver();

        expect(warnings).toEqual(['Answering a direct connection failed: the broker switch broke']);
    });
});
