import { describe, expect, test } from 'bun:test';
import { DIRECT_COMPRESSION, DIRECT_COMPRESSION_OFFERED, DIRECT_STREAM_COMPRESSION, type DirectCompression } from '@ruimte/contracts';
import { localChannelProof } from '@ruimte/pulsar';
import { authenticateChannel } from './channel-auth.ts';
import type { DirectChannel } from './data-channel.ts';

const SECRET = 'the-local-secret';
const DAEMON_ID = 'daemon-1';
const BINDING = 'binding';

function fakeChannel(): {
    channel: DirectChannel;
    sent: string[];
    compressionAtSend: Array<DirectCompression | null>;
    deflating: () => boolean;
    compression: () => DirectCompression | null;
    answer(frame: object): void;
} {
    const sent: string[] = [];
    const compressionAtSend: Array<DirectCompression | null> = [];
    let reader: (frame: string) => void = () => undefined;
    let compression: DirectCompression | null = null;
    const channel: DirectChannel = {
        label: 'ruimte',
        isOpen: true,
        get deflating() {
            return compression !== null;
        },
        get compression() {
            return compression;
        },
        send: (data) => {
            sent.push(String(data));
            compressionAtSend.push(compression);
            return 1;
        },
        bufferedAmount: () => 0,
        close: () => undefined,
        onClose: () => undefined,
        onDrain: () => undefined,
        receiveWith: (listener) => {
            reader = listener;
        },
        receiveBinaryWith: () => undefined,
        deflate: (mode: DirectCompression = DIRECT_COMPRESSION) => {
            compression = mode;
        },
        acceptDeflated: () => undefined
    };
    return {
        channel,
        sent,
        compressionAtSend,
        deflating: () => compression !== null,
        compression: () => compression,
        answer: (frame) => reader(JSON.stringify(frame))
    };
}

function authenticate(channel: DirectChannel): ReturnType<typeof authenticateChannel> {
    return authenticateChannel({
        channel,
        binding: BINDING,
        handshake: {
            challenge: () => ({ challenge: 'c', daemon: { id: DAEMON_ID, publicKey: 'key', signature: 'signed' } }),
            redeemChannel: async () => null,
            spend: () => true
        },
        daemonId: DAEMON_ID,
        localSecret: SECRET,
        reachability: 'lan'
    });
}

async function secretProof(extra: object = {}): Promise<object> {
    return { type: 'direct.secret', challenge: 'c', proof: await localChannelProof(SECRET, DAEMON_ID, 'c', BINDING), ...extra };
}

describe('authenticateChannel', () => {
    test('the challenge offers streaming and stateless deflate, and enables the chosen mode after the verdict', async () => {
        for (const chosen of [DIRECT_STREAM_COMPRESSION, DIRECT_COMPRESSION] as const) {
            const { channel, sent, compressionAtSend, deflating, compression, answer } = fakeChannel();
            const access = authenticate(channel);
            expect(JSON.parse(sent[0]!).compression).toEqual([...DIRECT_COMPRESSION_OFFERED]);
            answer(await secretProof({ compression: chosen }));
            expect(await access).toEqual({ reachability: 'lan', sessionId: null });
            expect(JSON.parse(sent[1]!).type).toBe('direct.accepted');
            expect(deflating()).toBe(true);
            expect(compression()).toBe(chosen);
            expect(compressionAtSend).toEqual([null, null]);
            channel.send('{"id":"application"}');
            expect(compressionAtSend).toEqual([null, null, chosen]);
        }
    });

    test('a client that chose nothing, or something this daemon does not know, gets every frame as it is', async () => {
        for (const extra of [{}, { compression: 'zstd' }]) {
            const { channel, deflating, compression, answer } = fakeChannel();
            const access = authenticate(channel);
            answer(await secretProof(extra));
            expect(await access).not.toBeNull();
            expect(deflating()).toBe(false);
            expect(compression()).toBeNull();
        }
    });
});
