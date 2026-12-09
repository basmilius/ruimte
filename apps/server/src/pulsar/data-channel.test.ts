import { describe, expect, test } from 'bun:test';
import { constants as zlibConstants, createDeflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';
import {
    BinaryFrameAssembler,
    DeflatedFrameAssembler,
    DIRECT_BINARY_PIECE_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MIN_BYTES,
    DIRECT_PIECE_CHARS,
    DIRECT_STREAM_COMPRESSION,
    encodeStreamPayload,
    FrameAssembler,
    isStreamPiece,
    splitDeflatedFrame,
    splitFrame,
    splitStreamFrame
} from '@ruimte/contracts';
import { HIGH_WATER_MARK, LOW_WATER_MARK, OutputGate, SOCKET_BACKPRESSURE_LIMIT } from '../backpressure.ts';
import { AUTHENTICATED_FRAME_CHARS, BINARY_LANE_BYTES, directChannel, TEXT_LANE_BYTES, type DirectChannel, type RawDataChannel } from './data-channel.ts';

class FakeRawChannel implements RawDataChannel {
    readonly label = 'ruimte';
    readyState: RawDataChannel['readyState'] = 'open';
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    readonly sent: Array<string | Uint8Array> = [];
    closeCalls = 0;
    throwOnSend = false;
    private readonly sentListeners: Array<() => void> = [];
    private readonly messageListeners: Array<(data: string | Uint8Array) => void> = [];
    private readonly stateListeners: Array<(state: RawDataChannel['readyState']) => void> = [];
    private readonly lowListeners: Array<() => void> = [];

    send(data: string | Uint8Array): void {
        if (this.throwOnSend) {
            throw new Error('Transport closed');
        }
        this.sent.push(data);
        this.bufferedAmount += typeof data === 'string' ? Buffer.byteLength(data) : data.byteLength;
        for (const listener of this.sentListeners) {
            listener();
        }
    }

    async waitForSent(count: number): Promise<void> {
        if (this.sent.length >= count) {
            return;
        }

        const arrival = Promise.withResolvers<void>();
        const listener = (): void => {
            if (this.sent.length >= count) {
                this.sentListeners.splice(this.sentListeners.indexOf(listener), 1);
                arrival.resolve();
            }
        };

        this.sentListeners.push(listener);
        await arrival.promise;
    }

    close(): void {
        this.closeCalls += 1;
        this.setState('closed');
    }

    onMessage(listener: (data: string | Uint8Array) => void): void {
        this.messageListeners.push(listener);
    }

    onState(listener: (state: RawDataChannel['readyState']) => void): void {
        this.stateListeners.push(listener);
    }

    onBufferedAmountLow(listener: () => void): void {
        this.lowListeners.push(listener);
    }

    setState(state: RawDataChannel['readyState']): void {
        this.readyState = state;
        for (const listener of this.stateListeners) {
            listener(state);
        }
    }

    deliver(data: string | Uint8Array): void {
        for (const listener of this.messageListeners) {
            listener(data);
        }
    }

    /* The SCTP queue emptied down to the threshold, the way werift reports it. */
    drainTo(amount: number): void {
        const crossed = this.bufferedAmount > this.bufferedAmountLowThreshold && amount <= this.bufferedAmountLowThreshold;
        this.bufferedAmount = amount;
        if (crossed) {
            for (const listener of this.lowListeners) {
                listener();
            }
        }
    }
}

class ControlledDeflater {
    readonly requests: Array<{ data: string } & ReturnType<typeof Promise.withResolvers<Uint8Array>>> = [];

    deflate(data: string): Promise<Uint8Array> {
        const request = { data, ...Promise.withResolvers<Uint8Array>() };
        this.requests.push(request);

        return request.promise;
    }

    async complete(index: number, result?: Uint8Array | Error): Promise<void> {
        const request = this.requests[index]!;
        if (result instanceof Error) {
            request.reject(result);
        } else {
            request.resolve(result ?? deflateRawSync(request.data));
        }

        await request.promise.catch(() => undefined);
    }
}

/* The channel warns when it drops a frame, which the test asserts through the count and keeps out of the output. */
function silenced(run: () => void): void {
    const warn = console.warn;
    console.warn = () => undefined;
    try {
        run();
    } finally {
        console.warn = warn;
    }
}

describe('directChannel', () => {
    test('a binary frame goes out in binary pieces the peer joins again, and counts its bytes', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frame = Uint8Array.from({ length: DIRECT_BINARY_PIECE_BYTES * 2 }, (_, index) => index % 251);
        expect(channel.send(frame)).toBe(frame.byteLength);
        // Two pieces fill the lane's share of the DataChannel; the third waits until it has room.
        expect(raw.sent).toHaveLength(2);
        expect(channel.bufferedAmount()).toBe(frame.byteLength + 3);
        raw.drainTo(0);
        expect(raw.sent).toHaveLength(3);
        const assembler = new BinaryFrameAssembler();
        const joined = raw.sent.map((piece) => assembler.push(piece as Uint8Array, Number.MAX_SAFE_INTEGER)).at(-1);
        expect(joined).toEqual({ kind: 'frame', frame });
    });

    test('a text frame goes ahead of binary pieces that wait, and both join again on the other side', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const picture = Uint8Array.from({ length: DIRECT_BINARY_PIECE_BYTES * 5 }, (_, index) => index % 13);
        channel.send(picture);
        channel.send('{"id":"1","ok":true,"result":{}}');
        expect(raw.sent[2]).toBe('={"id":"1","ok":true,"result":{}}');

        while (raw.sent.length < 7) {
            raw.drainTo(0);
        }
        const text = new FrameAssembler();
        const binary = new BinaryFrameAssembler();
        const frames = raw.sent.map((piece) =>
            typeof piece === 'string' ? text.push(piece, Number.MAX_SAFE_INTEGER) : binary.push(piece, Number.MAX_SAFE_INTEGER)
        );
        expect(frames.filter((result) => result.kind === 'frame')).toEqual([
            { kind: 'frame', frame: '{"id":"1","ok":true,"result":{}}' },
            { kind: 'frame', frame: picture }
        ]);
    });

    test('send answers the bytes of the whole frame, or 0 on a channel that is not open', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        expect(channel.send('{"text":"héllo"}')).toBe(Buffer.byteLength('{"text":"héllo"}'));
        expect(raw.sent).toEqual(['={"text":"héllo"}']);
        raw.readyState = 'connecting';
        expect(channel.send('{}')).toBe(0);
    });

    test('a channel that throws on send is closed and the frame counts as dropped', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        let closed = 0;
        channel.onClose(() => {
            closed += 1;
        });
        raw.throwOnSend = true;
        silenced(() => expect(channel.send('{}')).toBe(0));
        expect(closed).toBe(1);
        expect(channel.send('{}')).toBe(0);
    });

    test('a frame that would take the queue past the backpressure limit closes the channel and counts as dropped', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw, 1000);
        let closed = 0;
        channel.onClose(() => {
            closed += 1;
        });
        expect(channel.send('x'.repeat(600))).toBe(600);
        silenced(() => expect(channel.send('y'.repeat(600))).toBe(0));
        expect(raw.sent).toHaveLength(1);
        expect(raw.closeCalls).toBe(1);
        expect(closed).toBe(1);
    });

    test('a drain comes once the DataChannel and the lane are both under the low-water mark', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        expect(raw.bufferedAmountLowThreshold).toBe(BINARY_LANE_BYTES);
        let drains = 0;
        channel.onDrain(() => {
            drains += 1;
        });
        raw.bufferedAmount = 2_000_000;
        raw.drainTo(BINARY_LANE_BYTES + 1);
        expect(drains).toBe(0);
        raw.drainTo(BINARY_LANE_BYTES);
        expect(drains).toBe(1);

        raw.bufferedAmount = BINARY_LANE_BYTES + 1;
        channel.send(new Uint8Array((DIRECT_BINARY_PIECE_BYTES - 1) * 6));
        raw.drainTo(0);
        expect(channel.bufferedAmount()).toBeGreaterThan(LOW_WATER_MARK);
        expect(drains).toBe(1);
        raw.drainTo(0);
        expect(channel.bufferedAmount()).toBeLessThanOrEqual(LOW_WATER_MARK);
        expect(drains).toBe(2);
    });

    test('binary pieces that wait in the lane count toward the backpressure limit', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw, 200_000);
        raw.bufferedAmount = BINARY_LANE_BYTES + 1;
        expect(channel.send(new Uint8Array(100_000))).toBe(100_000);
        silenced(() => expect(channel.send(new Uint8Array(40_000))).toBe(0));
        expect(raw.closeCalls).toBe(1);
        expect(channel.bufferedAmount()).toBe(raw.bufferedAmount);
    });

    test('close tells its listeners once, whether it came from here or from the channel', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        let closed = 0;
        channel.onClose(() => {
            closed += 1;
        });
        channel.close(4001, 'Access revoked');
        raw.setState('closed');
        expect(raw.closeCalls).toBe(1);
        expect(closed).toBe(1);

        const other = new FakeRawChannel();
        const remote = directChannel(other);
        remote.onClose(() => {
            closed += 1;
        });
        other.setState('closing');
        expect(closed).toBe(1);
        other.setState('closed');
        expect(closed).toBe(2);
        // A listener that arrives after the end hears it straight away rather than never.
        remote.onClose(() => {
            closed += 1;
        });
        expect(closed).toBe(3);
    });

    test('no drain and no frame reach anyone once the channel closed', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames: string[] = [];
        let drains = 0;
        channel.receiveWith((frame) => frames.push(frame), AUTHENTICATED_FRAME_CHARS);
        channel.onDrain(() => {
            drains += 1;
        });
        channel.close(1000, 'done');
        raw.bufferedAmount = LOW_WATER_MARK + 10;
        raw.drainTo(0);
        raw.deliver('={"id":"1"}');
        expect(drains).toBe(0);
        expect(frames).toEqual([]);
    });

    test('pieces are joined into frames for the current reader, text or bytes', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames: string[] = [];
        channel.receiveWith((frame) => frames.push(frame), AUTHENTICATED_FRAME_CHARS);
        raw.deliver('+{"id":');
        raw.deliver(new TextEncoder().encode('="1"}'));
        expect(frames).toEqual(['{"id":"1"}']);
    });

    test('before a reader raises the limit, a large frame from the peer closes the channel', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.receiveWith(() => undefined, 16);
        raw.deliver(`=${'x'.repeat(17)}`);
        expect(raw.readyState).toBe('closed');
    });

    test('a frame below the threshold, or any frame before deflating, goes as text', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const large = `{"text":"${'x'.repeat(DIRECT_DEFLATE_MIN_BYTES * 2)}"}`;
        channel.send(large);
        channel.deflate();
        const small = `{"text":"${'x'.repeat(DIRECT_DEFLATE_MIN_BYTES - 20)}"}`;
        channel.send(small);
        expect(raw.sent).toEqual([`=${large}`, `=${small}`]);
    });

    test('a deflated frame keeps its place between text frames, ahead of binary pieces that wait', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.deflate();
        channel.send(Uint8Array.from({ length: DIRECT_BINARY_PIECE_BYTES * 3 }, (_, index) => index % 7));
        channel.send('{"id":"1"}');
        channel.send(`{"id":"2","text":"${'y'.repeat(DIRECT_DEFLATE_MIN_BYTES * 4)}"}`);
        channel.send('{"id":"3"}');
        await raw.waitForSent(5);
        // Two binary pieces were out before the frames; the third waits in the lane behind all three.
        expect(raw.sent.slice(2).map((piece) => (typeof piece === 'string' ? piece : `deflated:${piece[0]}`))).toEqual([
            '={"id":"1"}',
            'deflated:4',
            '={"id":"3"}'
        ]);
    });

    test('only one compression runs at a time and later text and binary wait in order', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        channel.deflate();
        const first = 'é'.repeat(DIRECT_DEFLATE_MIN_BYTES);
        const second = 'b'.repeat(DIRECT_DEFLATE_MIN_BYTES * 2);
        const picture = Uint8Array.of(20, 21, 22);
        channel.send(first);
        channel.send(second);
        channel.send('end');
        channel.send(picture);
        expect(io.requests.map(({ data }) => data)).toEqual([first]);
        expect(raw.sent).toEqual([]);
        expect(channel.bufferedAmount()).toBe(Buffer.byteLength(first) + Buffer.byteLength(second) + 3 + 4);

        await io.complete(0);
        expect(io.requests.map(({ data }) => data)).toEqual([first, second]);
        expect(raw.sent).toHaveLength(1);
        expect(channel.bufferedAmount()).toBe(raw.bufferedAmount + Buffer.byteLength(second) + 3 + 4);

        await io.complete(1);
        expect(raw.sent).toHaveLength(4);
        const compressed = new DeflatedFrameAssembler();
        for (const [index, frame] of [first, second].entries()) {
            const result = compressed.push(raw.sent[index] as Uint8Array, Number.MAX_SAFE_INTEGER);
            expect(result.kind).toBe('frame');
            if (result.kind === 'frame') {
                expect(inflateRawSync(result.frame).toString()).toBe(frame);
            }
        }

        expect(raw.sent[2]).toBe('=end');
        expect(new BinaryFrameAssembler().push(raw.sent[3] as Uint8Array, 100)).toEqual({ kind: 'frame', frame: picture });
        expect(channel.bufferedAmount()).toBe(raw.bufferedAmount);
        raw.drainTo(0);
        expect(channel.bufferedAmount()).toBe(0);
    });

    test('pending UTF-8 input and empty frames count toward admission and closure releases them', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const frame = '😀'.repeat(DIRECT_DEFLATE_MIN_BYTES);
        const bytes = Buffer.byteLength(frame);
        const channel = directChannel(raw, bytes + 2, (data) => io.deflate(data));
        channel.deflate();
        expect(channel.send(frame)).toBe(bytes);
        expect(channel.send('')).toBe(0);
        expect(channel.bufferedAmount()).toBe(bytes + 1);
        expect(channel.send('')).toBe(0);
        expect(channel.bufferedAmount()).toBe(bytes + 2);
        silenced(() => expect(channel.send('')).toBe(0));
        expect(raw.closeCalls).toBe(1);
        expect(channel.bufferedAmount()).toBe(0);

        await io.complete(0);
        expect(raw.sent).toEqual([]);
        expect(channel.bufferedAmount()).toBe(0);
    });

    test('compression can release backpressure and signal a drain without any raw drain event', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        let drains = 0;
        channel.onDrain(() => {
            drains += 1;
        });
        channel.deflate();
        channel.send('x'.repeat(LOW_WATER_MARK + 1));
        channel.send('y'.repeat(LOW_WATER_MARK + 1));
        expect(channel.bufferedAmount()).toBeGreaterThan(LOW_WATER_MARK);
        expect(raw.bufferedAmount).toBe(0);
        expect(drains).toBe(0);

        await io.complete(0);
        expect(channel.bufferedAmount()).toBeGreaterThan(LOW_WATER_MARK);
        expect(drains).toBe(0);

        await io.complete(1);
        expect(channel.bufferedAmount()).toBeGreaterThan(0);
        expect(channel.bufferedAmount()).toBeLessThan(LOW_WATER_MARK);
        expect(drains).toBe(1);
    });

    test('a drain listener can enqueue compression and postpone later listeners until pressure falls again', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        const notifications: string[] = [];
        const next = 'y'.repeat(LOW_WATER_MARK + 1);
        let reentered = false;
        channel.onDrain(() => {
            notifications.push('first');
            if (!reentered) {
                reentered = true;
                channel.send(next);
            }
        });
        channel.onDrain(() => notifications.push('second'));
        channel.deflate();
        channel.send('x'.repeat(DIRECT_DEFLATE_MIN_BYTES));

        await io.complete(0);
        expect(notifications).toEqual(['first']);
        expect(io.requests.map(({ data }) => data)).toEqual(['x'.repeat(DIRECT_DEFLATE_MIN_BYTES), next]);
        expect(raw.sent).toHaveLength(1);

        await io.complete(1);
        expect(notifications).toEqual(['first', 'first', 'second']);
        expect(raw.sent).toHaveLength(2);
        const result = new DeflatedFrameAssembler().push(raw.sent[1] as Uint8Array, Number.MAX_SAFE_INTEGER);
        expect(result.kind).toBe('frame');
        if (result.kind === 'frame') {
            expect(inflateRawSync(result.frame).toString()).toBe(next);
        }
    });

    test('a transport send failure during completion closes and discards following frames', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        let closes = 0;
        let drains = 0;
        channel.onClose(() => {
            closes += 1;
        });
        channel.onDrain(() => {
            drains += 1;
        });
        channel.deflate();
        channel.send('x'.repeat(DIRECT_DEFLATE_MIN_BYTES));
        channel.send('after');
        channel.send(Uint8Array.of(1, 2, 3));
        raw.throwOnSend = true;
        const warn = console.warn;
        console.warn = () => undefined;
        try {
            await io.complete(0);
        } finally {
            console.warn = warn;
        }

        expect(raw.sent).toEqual([]);
        expect(raw.closeCalls).toBe(1);
        expect(closes).toBe(1);
        expect(drains).toBe(0);
        expect(channel.bufferedAmount()).toBe(0);
        expect(channel.send('late')).toBe(0);
    });

    test('pending compression can pause the output gate and a completion drain repairs the terminal', async () => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        const screens: string[] = [];
        const gate = new OutputGate({
            socket: { send: (data) => channel.send(data), getBufferedAmount: () => channel.bufferedAmount() },
            share: channel.outputShare,
            screenOf: (sessionId, deliver) => {
                screens.push(sessionId);
                deliver('latest screen');

                return true;
            }
        });
        channel.onDrain(() => gate.onDrain());
        channel.deflate();
        gate.send({ id: 'history', ok: true, result: { text: 'x'.repeat(HIGH_WATER_MARK + 1) } });
        gate.send({ type: 'event', event: 'session.output', payload: { sessionId: 'terminal', data: 'new output' } });
        expect(gate.staleSessions()).toEqual(['terminal']);
        expect(raw.sent).toEqual([]);
        expect(screens).toEqual([]);

        await io.complete(0);
        expect(screens).toEqual(['terminal']);
        expect(gate.staleSessions()).toEqual([]);
        expect(raw.sent).toHaveLength(2);
        const result = new FrameAssembler().push(raw.sent[1] as string, 1_024);
        expect(result.kind).toBe('frame');
        if (result.kind === 'frame') {
            expect(JSON.parse(result.frame)).toEqual({
                type: 'event',
                event: 'session.resync',
                payload: { sessionId: 'terminal', screen: 'latest screen' }
            });
        }
    });

    test.each(['failure', 'larger output', 'synchronous throw'] as const)('%s sends the original text before later frames', async (outcome) => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => {
            if (outcome === 'synchronous throw') {
                throw new Error('Compression unavailable');
            }

            return io.deflate(data);
        });
        channel.deflate();
        const frame = 'x'.repeat(DIRECT_DEFLATE_MIN_BYTES);
        channel.send(frame);
        channel.send('after');
        if (outcome === 'synchronous throw') {
            await raw.waitForSent(2);
            expect(raw.sent).toEqual([`=${frame}`, '=after']);
        } else {
            expect(raw.sent).toEqual([]);
            await io.complete(0, outcome === 'failure' ? new Error('Compression unavailable') : new Uint8Array(frame.length));
            expect(raw.sent).toEqual([`=${frame}`, '=after']);
        }

        expect(channel.isOpen).toBe(true);
        expect(channel.bufferedAmount()).toBe(Buffer.byteLength(frame) + 7);
    });

    test.each(['local', 'remote'] as const)('%s close discards pending text and binary and ignores late compression', async (side) => {
        const raw = new FakeRawChannel();
        const io = new ControlledDeflater();
        const channel = directChannel(raw, SOCKET_BACKPRESSURE_LIMIT, (data) => io.deflate(data));
        let closes = 0;
        let drains = 0;
        channel.onClose(() => {
            closes += 1;
        });
        channel.onDrain(() => {
            drains += 1;
        });
        channel.deflate();
        channel.send('x'.repeat(DIRECT_DEFLATE_MIN_BYTES));
        channel.send('y'.repeat(DIRECT_DEFLATE_MIN_BYTES));
        channel.send(Uint8Array.of(1, 2, 3));
        if (side === 'local') {
            channel.close(1000, 'Done');
        } else {
            raw.setState('closed');
        }

        expect(channel.bufferedAmount()).toBe(0);
        expect(closes).toBe(1);
        await io.complete(0);
        expect(raw.sent).toEqual([]);
        expect(io.requests).toHaveLength(1);
        expect(channel.send('late')).toBe(0);
        expect(drains).toBe(0);
        expect(closes).toBe(1);
    });

    test('text past what the DataChannel may hold waits in its lane, counts toward bufferedAmount and goes on in order', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames = Array.from({ length: 40 }, (_, index) => `{"id":"${index}","text":"${'t'.repeat(DIRECT_PIECE_CHARS)}"}`);
        for (const frame of frames) {
            expect(channel.send(frame)).toBe(Buffer.byteLength(frame));
        }
        expect(raw.bufferedAmount).toBeLessThanOrEqual(TEXT_LANE_BYTES + DIRECT_PIECE_CHARS * 2);
        expect(channel.bufferedAmount()).toBeGreaterThan(frames.join('').length);

        while (raw.sent.length < frames.length * 2) {
            raw.drainTo(0);
        }
        const assembler = new FrameAssembler();
        const joined = raw.sent.flatMap((piece) => {
            const result = assembler.push(piece as string, Number.MAX_SAFE_INTEGER);
            return result.kind === 'frame' ? [result.frame] : [];
        });
        expect(joined).toEqual(frames);
        raw.drainTo(0);
        expect(channel.bufferedAmount()).toBe(0);
    });

    test('a binary piece waits while text waits, and goes once the text is out', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.send('x'.repeat(TEXT_LANE_BYTES * 2));
        channel.send(new Uint8Array(10));
        expect(raw.sent.every((piece) => typeof piece === 'string')).toBe(true);
        while (raw.sent.every((piece) => typeof piece === 'string')) {
            raw.drainTo(0);
        }
        expect(raw.sent.at(-1)).toBeInstanceOf(Uint8Array);
        expect(
            raw.sent
                .slice(0, -1)
                .map((piece) => piece as string)
                .join('')
                .replace(/[+=]/g, '')
        ).toBe('x'.repeat(TEXT_LANE_BYTES * 2));
    });
});

function createStreamEncoder(): { encode(text: string): Promise<Uint8Array<ArrayBuffer>>; destroy(): void } {
    const stream = createDeflateRaw({ level: 6 });

    return {
        encode(text: string): Promise<Uint8Array<ArrayBuffer>> {
            const utf8 = Buffer.from(text, 'utf8');

            return new Promise((resolve, reject) => {
                const chunks: Buffer[] = [];
                const onData = (chunk: Buffer): void => {
                    chunks.push(chunk);
                };
                const onError = (error: Error): void => {
                    stream.off('data', onData);
                    stream.off('error', onError);
                    reject(error);
                };
                stream.on('data', onData);
                stream.on('error', onError);
                stream.write(utf8);
                stream.flush(zlibConstants.Z_SYNC_FLUSH, () => {
                    stream.off('data', onData);
                    stream.off('error', onError);
                    resolve(encodeStreamPayload(Buffer.concat(chunks), utf8.byteLength));
                });
            });
        },
        destroy(): void {
            stream.destroy();
        }
    };
}

function wirePair(): { a: DirectChannel; b: DirectChannel; rawA: FakeRawChannel; rawB: FakeRawChannel } {
    const rawA = new FakeRawChannel();
    const rawB = new FakeRawChannel();
    const sendA = rawA.send.bind(rawA);
    const sendB = rawB.send.bind(rawB);
    rawA.send = (data) => {
        sendA(data);
        rawB.deliver(data);
        rawA.drainTo(0);
    };
    rawB.send = (data) => {
        sendB(data);
        rawA.deliver(data);
        rawB.drainTo(0);
    };

    return { a: directChannel(rawA), b: directChannel(rawB), rawA, rawB };
}

function collectFrames(channel: DirectChannel, expected: number, maxChars: number = AUTHENTICATED_FRAME_CHARS): Promise<string[]> {
    const frames: string[] = [];
    const done = Promise.withResolvers<string[]>();
    channel.receiveWith((frame) => {
        frames.push(frame);

        if (frames.length === expected) {
            done.resolve(frames);
        }
    }, maxChars);

    return done.promise;
}

function waitForClose(channel: DirectChannel): Promise<void> {
    const done = Promise.withResolvers<void>();
    channel.onClose(() => done.resolve());

    return done.promise;
}

describe('directChannel streaming and bidirectional deflate', () => {
    test('stream mode compresses small consecutive frames with a shared window and round-trips bidirectionally', async () => {
        const { a, b, rawA, rawB } = wirePair();
        const deltas = Array.from({ length: 12 }, (_, index) =>
            JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'chat-streaming-window', seq: index + 1, delta: `token-${index} ` } })
        );
        const requests = [
            JSON.stringify({ id: '1', type: 'project.save', payload: { doc: 'repeated-node-structure '.repeat(30) } }),
            '',
            JSON.stringify({ id: '2', type: 'chat.send', payload: { chatId: 'chat-streaming-window', text: 'hello' } })
        ];
        const receivedAtA = collectFrames(a, requests.length);
        const receivedAtB = collectFrames(b, deltas.length);
        a.deflate(DIRECT_STREAM_COMPRESSION);
        b.deflate(DIRECT_STREAM_COMPRESSION);

        for (const frame of deltas) {
            a.send(frame);
        }

        for (const frame of requests) {
            b.send(frame);
        }

        expect(await receivedAtB).toEqual(deltas);
        expect(await receivedAtA).toEqual(requests);
        // Every non-empty delta went as a stream piece (`0x05`/`0x06`), and the shared window shrunk total bytes heavily.
        expect(rawA.sent.every((piece) => piece instanceof Uint8Array && isStreamPiece(piece))).toBe(true);
        const rawDeltaBytes = deltas.reduce((sum, frame) => sum + Buffer.byteLength(frame), 0);
        const wireDeltaBytes = rawA.sent.reduce((sum, piece) => sum + (typeof piece === 'string' ? Buffer.byteLength(piece) : piece.byteLength), 0);
        expect(wireDeltaBytes).toBeLessThan(rawDeltaBytes * 0.45);
        // The empty string went as plain text `=` without desyncing the following stream frame.
        expect(rawB.sent[1]).toBe('=');
        a.close(1000, 'done');
        b.close(1000, 'done');
    });

    test('compressed inbound pieces are rejected before negotiation and in legacy unidirectional deflate mode', () => {
        for (const mode of ['none', 'legacy'] as const) {
            for (const kind of ['stateless', 'stream'] as const) {
                const raw = new FakeRawChannel();
                const channel = directChannel(raw);
                const frames: string[] = [];
                channel.receiveWith((frame) => frames.push(frame), AUTHENTICATED_FRAME_CHARS);

                if (mode === 'legacy') {
                    channel.deflate(DIRECT_COMPRESSION);
                }

                const [piece] = kind === 'stateless' ? splitDeflatedFrame(deflateRawSync('{"id":"1"}')) : splitStreamFrame(Uint8Array.of(0x02, 0x01, 0x02));
                raw.deliver(piece!);
                expect(raw.readyState).toBe('closed');
                expect(frames).toEqual([]);
            }
        }
    });

    test('acceptDeflated accepts stateless deflated inbound frames, rejects stream pieces, and keeps outbound plain', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames = collectFrames(channel, 1);
        channel.acceptDeflated();

        const large = `{"id":"1","data":"${'a'.repeat(2_000)}"}`;
        channel.send(large);
        expect(raw.sent).toEqual([`=${large}`]);

        for (const piece of splitDeflatedFrame(deflateRawSync(large))) {
            raw.deliver(piece);
        }

        expect(await frames).toEqual([large]);

        const [streamPiece] = splitStreamFrame(Uint8Array.of(0x02, 0x01));
        raw.deliver(streamPiece!);
        expect(raw.readyState).toBe('closed');
    });

    test('stream mode preserves strict FIFO order across interleaved stateless deflated, stream deflated, and plain text frames', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames = collectFrames(channel, 4);
        channel.deflate(DIRECT_STREAM_COMPRESSION);

        const encoder = createStreamEncoder();
        const first = `{"id":"1","body":"${'alpha '.repeat(200)}"}`;
        const second = '{"id":"2","body":"plain"}';
        const third = `{"id":"3","body":"${'beta '.repeat(200)}"}`;
        const fourth = '{"id":"4","body":"plain-after-stream"}';

        const streamPayload = await encoder.encode(third);
        encoder.destroy();

        for (const piece of splitDeflatedFrame(deflateRawSync(first))) {
            raw.deliver(piece);
        }

        for (const piece of splitFrame(second)) {
            raw.deliver(piece);
        }

        for (const piece of splitStreamFrame(streamPayload)) {
            raw.deliver(piece);
        }

        for (const piece of splitFrame(fourth)) {
            raw.deliver(piece);
        }

        expect(await frames).toEqual([first, second, third, fourth]);
        channel.close(1000, 'done');
    });

    test('inbound stateless and stream decompression bombs and corrupt payloads close the channel', async () => {
        // 1. Stateless decompression bomb past maxBytes (`maxChars * 4`)
        const rawStateless = new FakeRawChannel();
        const statelessChannel = directChannel(rawStateless);
        const statelessClosed = waitForClose(statelessChannel);
        statelessChannel.receiveWith(() => undefined, 256);
        statelessChannel.deflate(DIRECT_STREAM_COMPRESSION);

        for (const piece of splitDeflatedFrame(deflateRawSync('x'.repeat(20_000)))) {
            rawStateless.deliver(piece);
        }

        await statelessClosed;
        expect(rawStateless.readyState).toBe('closed');

        // 2. Stream bomb with lying declared length (claims 10 bytes, inflates to 50,000 bytes)
        const rawBomb = new FakeRawChannel();
        const bombChannel = directChannel(rawBomb);
        const bombClosed = waitForClose(bombChannel);
        bombChannel.receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
        bombChannel.deflate(DIRECT_STREAM_COMPRESSION);

        const encoder = createStreamEncoder();
        const legitPayload = await encoder.encode('x'.repeat(50_000));
        encoder.destroy();
        // Rebuild payload with declared length = 10 while keeping the 50,000-byte compressed stream.
        const rawDeflated = new Uint8Array([...legitPayload.subarray(3), 0x00, 0x00, 0xff, 0xff]);
        const lyingPayload = encodeStreamPayload(rawDeflated, 10);

        for (const piece of splitStreamFrame(lyingPayload)) {
            rawBomb.deliver(piece);
        }

        await bombClosed;
        expect(rawBomb.readyState).toBe('closed');

        // 3. Stream frame with declared length exceeding limit is rejected synchronously before inflating
        const rawHuge = new FakeRawChannel();
        const hugeChannel = directChannel(rawHuge);
        hugeChannel.receiveWith(() => undefined, 100);
        hugeChannel.deflate(DIRECT_STREAM_COMPRESSION);
        const hugeHeader = encodeStreamPayload(Uint8Array.of(0x03, 0x00, 0x00, 0x00, 0xff, 0xff), 10_000);
        rawHuge.deliver(splitStreamFrame(hugeHeader)[0]!);
        expect(rawHuge.readyState).toBe('closed');

        // 4. Stream frame with BFINAL=1 (premature stream end) closes cleanly instead of hanging
        const rawFinal = new FakeRawChannel();
        const finalChannel = directChannel(rawFinal);
        const finalClosed = waitForClose(finalChannel);
        finalChannel.receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
        finalChannel.deflate(DIRECT_STREAM_COMPRESSION);
        const finalDeflated = deflateRawSync('hello');
        const finalPayload = encodeStreamPayload(Uint8Array.of(...finalDeflated, 0x00, 0x00, 0xff, 0xff), 5);

        for (const piece of splitStreamFrame(finalPayload)) {
            rawFinal.deliver(piece);
        }

        await finalClosed;
        expect(rawFinal.readyState).toBe('closed');
    });
});
