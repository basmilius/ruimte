import { describe, expect, test } from 'bun:test';
import { constants as zlibConstants, createDeflateRaw, deflateRawSync, inflateRawSync } from 'node:zlib';
import {
    BinaryFrameAssembler,
    decodeStreamPayload,
    DeflatedFrameAssembler,
    DIRECT_BINARY_PIECE_BYTES,
    DIRECT_COMPRESSION,
    DIRECT_DEFLATE_MAX_BYTES,
    DIRECT_DEFLATE_MIN_BYTES,
    DIRECT_PIECE_CHARS,
    DIRECT_STREAM_COMPRESSION,
    DIRECT_STREAM_MAX_BYTES,
    DIRECT_WINDOWS,
    DIRECT_WINDOWS_COMPRESSION,
    encodeStreamPayload,
    FrameAssembler,
    isBinaryPiece,
    isDeflatedPiece,
    isStreamPiece,
    splitDeflatedFrame,
    splitFrame,
    splitStreamFrame,
    type RequestType
} from '@ruimte/contracts';
import { HIGH_WATER_MARK, LOW_WATER_MARK, OutputGate, SOCKET_BACKPRESSURE_LIMIT } from '../backpressure.ts';
import {
    AUTHENTICATED_FRAME_CHARS,
    BINARY_LANE_BYTES,
    directChannel,
    INBOUND_BACKLOG_FRAMES,
    streamWindowOf,
    TEXT_LANE_BYTES,
    type DirectChannel,
    type RawDataChannel
} from './data-channel.ts';

class FakeRawChannel implements RawDataChannel {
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

async function silencedAsync(run: () => Promise<void>): Promise<void> {
    const warn = console.warn;
    console.warn = () => undefined;
    try {
        await run();
    } finally {
        console.warn = warn;
    }
}

function outputFrame(sessionId: string, data: string): string {
    return JSON.stringify({ type: 'event', event: 'session.output', payload: { sessionId, data } });
}

/* A stream piece's deflate bytes, inflated with no window before them: it throws when they point back into one. */
function inflatedAlone(piece: string | Uint8Array): string {
    const unpacked = decodeStreamPayload((piece as Uint8Array).subarray(1))!;

    return inflateRawSync(unpacked.deflated, { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('utf8');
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

    test('a reply that yields goes behind text and live frames, whole, and never holds terminal output at the gate', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const gate = new OutputGate({
            socket: { send: (data) => channel.send(data), getBufferedAmount: () => channel.bufferedAmount() },
            screenOf: () => false,
            share: channel.outputShare
        });
        channel.onDrain(() => gate.onDrain());
        const replies = [1, 2, 3].map((fill) => new Uint8Array(DIRECT_BINARY_PIECE_BYTES * 8).fill(fill));
        const live = new Uint8Array(100).fill(9);

        for (const reply of replies) {
            channel.sendYielding!(reply);
        }

        expect(channel.bufferedAmount()).toBe(raw.bufferedAmount);
        channel.send(live);
        gate.send({ type: 'event', event: 'session.output', payload: { sessionId: 's', data: 'typed' } });
        const before = raw.sent.length;
        raw.drainTo(0);
        expect(raw.sent[before]).toBe(`=${outputFrame('s', 'typed')}`);

        for (let i = 0; i < 40; i += 1) {
            raw.drainTo(0);
        }

        const binary = new BinaryFrameAssembler();
        const frames = raw.sent.flatMap((piece) => {
            const result = typeof piece === 'string' ? null : binary.push(piece, Number.MAX_SAFE_INTEGER);

            return result?.kind === 'frame' ? [result.frame] : [];
        });
        expect(frames).toEqual([replies[0]!, live, replies[1]!, replies[2]!]);
    });

    test('a second channel takes every binary frame, and what waits in either one holds the next piece back', () => {
        const raw = new FakeRawChannel();
        const bulk = new FakeRawChannel();
        const channel = directChannel(raw);
        expect(channel.carryBinaryOver(bulk)).toBe(true);

        const frame = new Uint8Array(4 * DIRECT_BINARY_PIECE_BYTES).fill(7);
        channel.sendYielding!(frame);
        const sentAtOnce = bulk.sent.length;
        expect(sentAtOnce).toBeLessThan(4);
        channel.send('{"text":"typed"}');
        expect(raw.sent).toEqual(['={"text":"typed"}']);

        raw.bufferedAmount = BINARY_LANE_BYTES;
        bulk.drainTo(BINARY_LANE_BYTES / 2);
        expect(bulk.sent).toHaveLength(sentAtOnce);
        raw.drainTo(0);
        expect(bulk.sent.length).toBeGreaterThan(sentAtOnce);

        for (let i = 0; i < 5; i += 1) {
            bulk.drainTo(0);
        }

        const binary = new BinaryFrameAssembler();
        expect(bulk.sent.map((piece) => binary.push(piece as Uint8Array, Number.MAX_SAFE_INTEGER)).at(-1)).toEqual({ kind: 'frame', frame });
        channel.close(1000, 'done');
        expect(bulk.closeCalls).toBe(1);
    });

    test('a second channel that comes after a binary frame went out is not used, so no stream overtakes itself', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.send(new Uint8Array(10));
        expect(channel.carryBinaryOver(new FakeRawChannel())).toBe(false);
        channel.send(new Uint8Array(10));
        expect(raw.sent).toHaveLength(2);
    });

    test('replies that yield count toward the backpressure limit', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw, 200_000);
        channel.sendYielding!(new Uint8Array(150_000));
        silenced(() => channel.sendYielding!(new Uint8Array(100_000)));
        expect(raw.closeCalls).toBe(1);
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

    test('a binary piece goes to the binary reader, and closes a channel that has none', () => {
        const piece = Uint8Array.of(0x02, 7, 8, 9);
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frames: string[] = [];
        const pieces: Uint8Array[] = [];
        channel.receiveWith((frame) => frames.push(frame), AUTHENTICATED_FRAME_CHARS);
        channel.receiveBinaryWith((received) => pieces.push(received));
        raw.deliver(piece);
        raw.deliver(new TextEncoder().encode('={"id":"1"}'));
        expect(pieces).toEqual([piece]);
        expect(frames).toEqual(['{"id":"1"}']);
        expect(raw.readyState).toBe('open');

        const unread = new FakeRawChannel();
        directChannel(unread).receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
        unread.deliver(piece);
        expect(unread.readyState).toBe('closed');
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
        await silencedAsync(() => io.complete(0));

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

    test('terminal output goes past the video that waits, also once that fills the whole channel', () => {
        const raw = new FakeRawChannel();
        const bulk = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.carryBinaryOver(bulk);
        const gate = new OutputGate({
            socket: { send: (data) => channel.send(data), getBufferedAmount: () => channel.bufferedAmount() },
            share: channel.outputShare,
            screenOf: () => true
        });
        channel.onDrain(() => gate.onDrain());
        const text = (): number => raw.sent.filter((piece) => typeof piece === 'string').length;
        gate.sendBinary(new Uint8Array(HIGH_WATER_MARK + 1));
        gate.send({ type: 'event', event: 'session.output', payload: { sessionId: 'terminal', data: 'echo' } });
        expect(text()).toBe(1);
        expect(gate.staleSessions()).toEqual([]);

        // A backlog of text still makes output wait, and it goes on while the video does not.
        raw.bufferedAmount = TEXT_LANE_BYTES;
        gate.send({ type: 'event', event: 'session.output', payload: { sessionId: 'terminal', data: 'later' } });
        expect(text()).toBe(1);
        expect(gate.waitingSessions()).toEqual(['terminal']);
        raw.drainTo(0);
        expect(text()).toBe(2);
        expect(channel.bufferedAmount()).toBeGreaterThan(LOW_WATER_MARK);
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
                    resolve(encodeStreamPayload(Buffer.concat(chunks), [utf8.byteLength]));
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

function collectFrames(channel: DirectChannel, expected: number): Promise<string[]> {
    const frames: string[] = [];
    const done = Promise.withResolvers<string[]>();
    channel.receiveWith((frame) => {
        frames.push(frame);

        if (frames.length === expected) {
            done.resolve(frames);
        }
    }, AUTHENTICATED_FRAME_CHARS);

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
            JSON.stringify({ type: 'event', event: 'session.output', payload: { sessionId: 'node-1', data: 'repeated-terminal-output '.repeat(30) } }),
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
        // Every delta went in a stream piece (`0x05`/`0x06`), and the shared window shrunk total bytes heavily.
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

    test('inbound stateless and stream decompression bombs and corrupt payloads close the channel', () => silencedAsync(bombsCloseTheChannel));

    test('a frame with no source goes deflated on its own or as text, never against the window', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const small = JSON.stringify({ id: '1', ok: true, result: { content: 'TOKEN=abc' } });
        const large = JSON.stringify({ id: '2', ok: true, result: { content: 'TOKEN=abc '.repeat(200) } });
        channel.deflate(DIRECT_STREAM_COMPRESSION);
        channel.send(outputFrame('node-1', 'TOKEN=abc '.repeat(200)));
        channel.send(small);
        channel.send(large);
        await raw.waitForSent(3);

        expect(isStreamPiece(raw.sent[0] as Uint8Array)).toBe(true);
        expect(raw.sent[1]).toBe(`=${small}`);
        expect(isDeflatedPiece(raw.sent[2] as Uint8Array)).toBe(true);
        expect(inflateRawSync((raw.sent[2] as Uint8Array).subarray(1)).toString('utf8')).toBe(large);
    });

    test("a terminal's output shares the window with its own earlier output and with no other terminal's", async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const data = 'API_KEY=sk-live-9f8a7b6c5d4e3f2a1b0c in /home/person/project/.env\r\n';
        channel.deflate(DIRECT_STREAM_COMPRESSION);

        for (const sessionId of ['node-1', 'node-1', 'node-2', 'node-2']) {
            channel.send(outputFrame(sessionId, data));
            await raw.waitForSent(raw.sent.length + 1);
        }

        const [first, repeated, other, otherRepeated] = raw.sent as Uint8Array[];
        expect(repeated!.byteLength).toBeLessThan(first!.byteLength / 3);
        expect(otherRepeated!.byteLength).toBeLessThan(other!.byteLength / 3);
        expect(inflatedAlone(first!)).toBe(outputFrame('node-1', data));
        expect(() => inflatedAlone(repeated!)).toThrow();
        // The other terminal's first frame reads back without the window before it, so nothing in it leans on the first terminal's output.
        expect(inflatedAlone(other!)).toBe(outputFrame('node-2', data));
    });

    test('streamWindowOf names a terminal or a chat from its event and nothing else', () => {
        const chatEvent = JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'chat-1', event: { type: 'info' } } });
        const status = JSON.stringify({ type: 'event', event: 'chat.status', payload: { chatId: 'chat-1', info: {} } });
        expect(streamWindowOf(outputFrame('node-1', 'a'))).toEqual(streamWindowOf(outputFrame('node-1', 'b')));
        expect(streamWindowOf(outputFrame('node-1', 'a'))?.source).not.toBe(streamWindowOf(outputFrame('node-2', 'a'))!.source);
        expect(streamWindowOf(chatEvent)?.source).not.toBe(streamWindowOf(outputFrame('chat-1', 'a'))!.source);
        expect(streamWindowOf(status)).toEqual({ source: streamWindowOf(chatEvent)!.source, joins: true });
        expect(streamWindowOf(JSON.stringify({ id: '1', ok: true, result: { type: 'event', event: 'session.output' } }))).toBeNull();
        expect(streamWindowOf(JSON.stringify({ type: 'event', event: 'project.changed', payload: { sessionId: 'node-1' } }))).toBeNull();
        expect(streamWindowOf(JSON.stringify({ type: 'event', event: 'session.output', payload: { data: 'a', sessionId: 'node-1' } }))).toBeNull();
    });

    test('a burst goes through the compressor in a few passes, in order, with a binary frame after it', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const rawPeer = new FakeRawChannel();
        const peer = directChannel(rawPeer);
        const frames = Array.from({ length: 1_000 }, (_, i) => outputFrame('node-1', `line ${i} compiled src/module-${i % 17}.ts\r\n`));
        const received = collectFrames(peer, frames.length);
        channel.deflate(DIRECT_STREAM_COMPRESSION);
        peer.deflate(DIRECT_STREAM_COMPRESSION);

        for (const frame of frames) {
            channel.send(frame);
        }

        channel.send(new Uint8Array(100));

        while (raw.sent.length === 0 || !isBinaryPiece(raw.sent.at(-1) as Uint8Array)) {
            await raw.waitForSent(raw.sent.length + 1);
        }

        const streamed = raw.sent.slice(0, -1) as Uint8Array[];
        expect(streamed.every((piece) => isStreamPiece(piece))).toBe(true);
        // The first frame goes alone; what waited behind it goes in as few stream frames as hold it.
        expect(streamed.length).toBeLessThanOrEqual(2 + Math.ceil(frames.reduce((sum, frame) => sum + frame.length, 0) / DIRECT_STREAM_MAX_BYTES));

        for (const piece of streamed) {
            rawPeer.deliver(piece);
        }

        expect(await received).toEqual(frames);
    });

    test('frames that wait for the compressor count toward bufferedAmount, and a drain comes once they are out', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frame = outputFrame('node-1', 'x'.repeat(DIRECT_STREAM_MAX_BYTES - 1_024));
        const sends = Math.ceil(LOW_WATER_MARK / frame.length) + 1;
        let drains = 0;
        channel.onDrain(() => {
            drains += 1;
        });
        channel.deflate(DIRECT_STREAM_COMPRESSION);

        for (let i = 0; i < sends; i++) {
            channel.send(frame);
        }

        expect(channel.bufferedAmount()).toBe(sends * frame.length);
        expect(drains).toBe(0);

        await raw.waitForSent(sends);
        expect(raw.sent.every((piece) => isStreamPiece(piece as Uint8Array))).toBe(true);
        expect(channel.bufferedAmount()).toBeLessThan(LOW_WATER_MARK);
        expect(drains).toBeGreaterThan(0);
    });

    test('a frame of a terminal too large for a stream frame goes deflated on its own', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const frame = outputFrame('node-1', 'x'.repeat(DIRECT_STREAM_MAX_BYTES));
        channel.deflate(DIRECT_STREAM_COMPRESSION);
        channel.send(frame);
        await raw.waitForSent(1);

        expect(inflateRawSync((raw.sent[0] as Uint8Array).subarray(1)).toString('utf8')).toBe(frame);
    });

    test('a deflated frame that inflates past what a frame may be closes the channel', () =>
        silencedAsync(async () => {
            const raw = new FakeRawChannel();
            const channel = directChannel(raw);
            const closed = waitForClose(channel);
            const frames: string[] = [];
            channel.receiveWith((frame) => frames.push(frame), AUTHENTICATED_FRAME_CHARS);
            channel.deflate(DIRECT_STREAM_COMPRESSION);

            for (const piece of splitDeflatedFrame(deflateRawSync(Buffer.alloc(DIRECT_DEFLATE_MAX_BYTES + 1, 'a')))) {
                raw.deliver(piece);
            }

            await closed;
            expect(frames).toEqual([]);
        }));

    test('a peer that sends deflated frames faster than they inflate is closed at the backlog limit', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const [piece] = splitDeflatedFrame(deflateRawSync('{"id":"1","type":"endpoint.info","payload":{}}'));
        channel.receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
        channel.deflate(DIRECT_STREAM_COMPRESSION);

        for (let i = 0; i < INBOUND_BACKLOG_FRAMES; i++) {
            raw.deliver(piece!);
        }

        expect(raw.readyState).toBe('open');
        silenced(() => raw.deliver(piece!));
        expect(raw.readyState).toBe('closed');
    });
});

describe('directChannel with a window per source', () => {
    const SECRET = 'API_KEY=sk-live-9f8a7b6c5d4e3f2a1b0c in /home/person/project/.env\r\n';

    /* Sends one frame and answers the single piece it went in, so nothing waits long enough to be batched. */
    async function sendAlone(raw: FakeRawChannel, channel: DirectChannel, frame: string, repeats?: RequestType): Promise<Uint8Array> {
        const before = raw.sent.length;
        channel.send(frame, repeats);
        await raw.waitForSent(before + 1);

        return raw.sent[before] as Uint8Array;
    }

    test('sources that take turns each keep their window, and arrive in the order they were sent', async () => {
        const { a, b, rawA } = wirePair();
        const frames = Array.from({ length: 40 }, (_, i) => outputFrame(`node-${i % DIRECT_WINDOWS}`, `${SECRET}${i}`));
        const received = collectFrames(b, frames.length);
        a.deflate(DIRECT_WINDOWS_COMPRESSION);
        b.deflate(DIRECT_WINDOWS_COMPRESSION);

        for (const frame of frames) {
            a.send(frame);
        }

        expect(await received).toEqual(frames);
        const sizes = (rawA.sent as Uint8Array[]).map((piece) => piece.byteLength);
        const later = sizes.slice(DIRECT_WINDOWS);
        expect(Math.max(...later)).toBeLessThan(Math.min(...sizes.slice(0, DIRECT_WINDOWS)) / 2);
        a.close(1000, 'done');
        b.close(1000, 'done');
    });

    test('a source past the last window takes that of the one quiet the longest, with nothing of it in reach', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const rawPeer = new FakeRawChannel();
        const peer = directChannel(rawPeer);
        channel.deflate(DIRECT_WINDOWS_COMPRESSION);
        peer.deflate(DIRECT_WINDOWS_COMPRESSION);

        for (let i = 0; i < DIRECT_WINDOWS; i++) {
            await sendAlone(raw, channel, outputFrame(`node-${i}`, SECRET));
        }

        // The first is used again, so the second is the quietest.
        await sendAlone(raw, channel, outputFrame('node-0', SECRET));
        const taken = await sendAlone(raw, channel, outputFrame('newcomer', SECRET));

        expect(taken[1]).toBe(1);
        const unpacked = decodeStreamPayload(taken.subarray(2))!;
        expect(inflateRawSync(unpacked.deflated, { finishFlush: zlibConstants.Z_SYNC_FLUSH }).toString('utf8')).toBe(outputFrame('newcomer', SECRET));

        const received = collectFrames(peer, raw.sent.length);

        for (const piece of raw.sent) {
            rawPeer.deliver(piece);
        }

        expect((await received).at(-1)).toBe(outputFrame('newcomer', SECRET));
    });

    test('a status shares the window its chat has, and takes none for a chat this client does not follow', async () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        const status = (chatId: string): string => JSON.stringify({ type: 'event', event: 'chat.status', payload: { chatId, info: { title: SECRET } } });
        channel.deflate(DIRECT_WINDOWS_COMPRESSION);
        await sendAlone(raw, channel, JSON.stringify({ type: 'event', event: 'chat.event', payload: { chatId: 'followed', text: SECRET } }));

        expect(isStreamPiece(await sendAlone(raw, channel, status('followed')))).toBe(true);
        expect((await sendAlone(raw, channel, status('elsewhere'))) as unknown).toBe(`=${status('elsewhere')}`);
    });

    test('replies to a request that repeats share a window, and only where there is more than one', async () => {
        const reply = (id: string): string => JSON.stringify({ id, ok: true, result: { skills: Array.from({ length: 40 }, (_, i) => `skill ${i * 7919}`) } });
        const sizes: Record<string, number[]> = {};

        for (const mode of [DIRECT_WINDOWS_COMPRESSION, DIRECT_STREAM_COMPRESSION] as const) {
            const raw = new FakeRawChannel();
            const channel = directChannel(raw);
            channel.deflate(mode);
            sizes[mode] = [];

            for (const id of ['1', '2']) {
                sizes[mode].push((await sendAlone(raw, channel, reply(id), 'skills.list')).length);
            }
        }

        const [first, second] = sizes[DIRECT_WINDOWS_COMPRESSION]!;
        expect(second!).toBeLessThan(first! / 4);
        expect(sizes[DIRECT_STREAM_COMPRESSION]![0]).toBe(sizes[DIRECT_STREAM_COMPRESSION]![1]!);
    });

    test('a frame that names a window no sender has closes the channel', () => {
        const raw = new FakeRawChannel();
        const channel = directChannel(raw);
        channel.deflate(DIRECT_WINDOWS_COMPRESSION);
        silenced(() => raw.deliver(splitStreamFrame(Uint8Array.of(DIRECT_WINDOWS, 1, 1, 0))[0]!));

        expect(raw.readyState).toBe('closed');
    });
});

async function bombsCloseTheChannel(): Promise<void> {
    // 1. A stateless frame that inflates past what the reader takes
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
    const rawDeflated = new Uint8Array([...legitPayload.subarray(4), 0x00, 0x00, 0xff, 0xff]);
    const lyingPayload = encodeStreamPayload(rawDeflated, [10]);

    for (const piece of splitStreamFrame(lyingPayload)) {
        rawBomb.deliver(piece);
    }

    await bombClosed;
    expect(rawBomb.readyState).toBe('closed');

    // 3. A stream frame that declares more than a stream frame may hold is refused before a byte is inflated
    const rawHuge = new FakeRawChannel();
    const hugeChannel = directChannel(rawHuge);
    hugeChannel.receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
    hugeChannel.deflate(DIRECT_STREAM_COMPRESSION);
    // One frame of 65,537 bytes: a count of 1, then the length in three bytes of seven bits.
    rawHuge.deliver(splitStreamFrame(Uint8Array.of(0x01, 0x81, 0x80, 0x04, 0x03, 0x00))[0]!);
    expect(rawHuge.readyState).toBe('closed');

    // 4. Stream frame with BFINAL=1 (premature stream end) closes cleanly instead of hanging
    const rawFinal = new FakeRawChannel();
    const finalChannel = directChannel(rawFinal);
    const finalClosed = waitForClose(finalChannel);
    finalChannel.receiveWith(() => undefined, AUTHENTICATED_FRAME_CHARS);
    finalChannel.deflate(DIRECT_STREAM_COMPRESSION);
    const finalDeflated = deflateRawSync('hello');
    const finalPayload = encodeStreamPayload(Uint8Array.of(...finalDeflated, 0x00, 0x00, 0xff, 0xff), [5]);

    for (const piece of splitStreamFrame(finalPayload)) {
        rawFinal.deliver(piece);
    }

    await finalClosed;
    expect(rawFinal.readyState).toBe('closed');
}
