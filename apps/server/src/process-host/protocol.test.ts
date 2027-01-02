import { expect, test } from 'bun:test';
import { encodeMessage, encodeOutput, frameReader, type Frame } from './protocol.ts';

test('frames survive a socket that cuts them anywhere', () => {
    const wire = Buffer.concat([
        encodeMessage({ type: 'write', id: 3, data: 'ls é\n' }),
        encodeOutput({ id: 3, offset: 2 ** 40, bytes: new Uint8Array([0, 27, 255]) }),
        encodeMessage({ type: 'exit', id: 3, exitCode: 0 })
    ]);

    for (const size of [1, 3, 7, wire.length]) {
        const frames: Frame[] = [];
        const read = frameReader((frame) =>
            frames.push(frame.kind === 'output' ? { kind: 'output', output: { ...frame.output, bytes: new Uint8Array(frame.output.bytes) } } : frame)
        );

        for (let at = 0; at < wire.length; at += size) {
            read(wire.subarray(at, at + size));
        }

        expect(frames).toEqual([
            { kind: 'message', message: { type: 'write', id: 3, data: 'ls é\n' } },
            { kind: 'output', output: { id: 3, offset: 2 ** 40, bytes: new Uint8Array([0, 27, 255]) } },
            { kind: 'message', message: { type: 'exit', id: 3, exitCode: 0 } }
        ]);
    }
});
