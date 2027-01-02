import { describe, expect, test } from 'bun:test';
import { DIRECT_COMPRESSION, DIRECT_COMPRESSION_OFFERED, DIRECT_EARLY_FRAME, type DirectCompression } from '@ruimte/contracts';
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
    compression: () => DirectCompression | null;
    answer(frame: object): void;
    held: string[];
} {
    const sent: string[] = [];
    const compressionAtSend: Array<DirectCompression | null> = [];
    const held: string[] = [];
    let reader: (frame: string) => void = () => undefined;
    let compression: DirectCompression | null = null;
    const channel: DirectChannel = {
        isOpen: true,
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
        holdFrames: (frames) => {
            held.push(...frames);
        },
        receiveBinaryWith: () => undefined,
        deflate: (mode: DirectCompression = DIRECT_COMPRESSION) => {
            compression = mode;
        },
        acceptDeflated: () => undefined,
        carryBinaryOver: () => false
    };
    return {
        channel,
        sent,
        compressionAtSend,
        compression: () => compression,
        held,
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
        for (const chosen of DIRECT_COMPRESSION_OFFERED) {
            const { channel, sent, compressionAtSend, compression, answer } = fakeChannel();
            const access = authenticate(channel);
            expect(JSON.parse(sent[0]!).compression).toEqual([...DIRECT_COMPRESSION_OFFERED]);
            answer(await secretProof({ compression: chosen }));
            expect(await access).toEqual({ reachability: 'lan', sessionId: null });
            expect(JSON.parse(sent[1]!).type).toBe('direct.accepted');
            expect(compression()).toBe(chosen);
            expect(compressionAtSend).toEqual([null, null]);
            channel.send('{"id":"application"}');
            expect(compressionAtSend).toEqual([null, null, chosen]);
        }
    });

    test('a client that chose nothing, or something this daemon does not know, gets every frame as it is', async () => {
        for (const extra of [{}, { compression: 'zstd' }]) {
            const { channel, compression, answer } = fakeChannel();
            const access = authenticate(channel);
            answer(await secretProof(extra));
            expect(await access).not.toBeNull();
            expect(compression()).toBeNull();
        }
    });

    test('one frame behind the proof waits for whoever reads the channel next, and a refused client has none read', async () => {
        const request = { id: 'protocol', type: 'endpoint.info', payload: {} };
        const admitted = fakeChannel();
        const access = authenticate(admitted.channel);
        expect(JSON.parse(admitted.sent[0]!).abilities).toContain(DIRECT_EARLY_FRAME);
        admitted.answer(await secretProof());
        admitted.answer(request);
        admitted.answer({ id: 'another' });
        expect(admitted.held).toEqual([]);
        expect(await access).not.toBeNull();
        expect(admitted.held).toEqual([JSON.stringify(request)]);

        const refused = fakeChannel();
        const refusal = authenticate(refused.channel);
        refused.answer(await secretProof({ proof: 'wrong' }));
        refused.answer(request);
        expect(await refusal).toBeNull();
        expect(refused.held).toEqual([]);
    });
});
