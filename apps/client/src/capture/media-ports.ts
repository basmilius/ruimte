import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny';
import type { CaptureSize } from '@/canvas-model/capture-size';
import { chooseEncoderConfig } from './encoding';
import type { Encoding, FrameSurface, RecorderPorts } from './recorder-worker';

/*
 * The browser's parts of a recording, for the worker only: its clock, an `OffscreenCanvas`, WebCodecs'
 * `VideoEncoder` and Mediabunny writing an MP4 with its index in front (`fastStart: 'in-memory'`), which
 * every player and chat reads with its duration. Only `recorder.worker.ts` imports this, so Mediabunny
 * stays out of the window's chunks.
 */

function surfaceOf(width: number, height: number): FrameSurface<VideoFrame> {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { alpha: false });

    if (context === null) {
        throw new Error('No 2D context for the recording canvas');
    }

    return {
        context,
        drawFrame(frame, x, y, drawWidth, drawHeight) {
            context.drawImage(frame as VideoFrame, x, y, drawWidth, drawHeight);
        },
        snapshot(timestamp, duration) {
            return new VideoFrame(canvas, { timestamp, duration });
        }
    };
}

async function encodingOf(size: CaptureSize, fps: number): Promise<Encoding<VideoFrame> | null> {
    const config = await chooseEncoderConfig(size, fps, async (candidate) => (await VideoEncoder.isConfigSupported(candidate)).supported === true);

    if (config === null) {
        return null;
    }

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const track = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(track, { frameRate: fps });
    await output.start();

    let failure: string | null = null;
    let bytes = 0;
    // The muxer takes packets one at a time and in order.
    let muxed: Promise<void> = Promise.resolve();

    const encoder = new VideoEncoder({
        output: (chunk, metadata) => {
            bytes += chunk.byteLength;
            const packet = EncodedPacket.fromEncodedChunk(chunk);

            muxed = muxed
                .then(() => track.add(packet, metadata))
                .catch((error: unknown) => {
                    failure ??= error instanceof Error ? error.message : String(error);
                });
        },
        error: (error) => {
            failure ??= error.message;
        }
    });

    encoder.configure(config);

    return {
        encode(frame, keyFrame) {
            encoder.encode(frame, { keyFrame });
        },
        queueSize: () => encoder.encodeQueueSize,
        encodedBytes: () => bytes,
        failure: () => failure,
        async finish() {
            await encoder.flush();
            encoder.close();
            await muxed;

            if (failure !== null) {
                throw new Error(failure);
            }

            await output.finalize();
            const buffer = output.target.buffer;

            if (buffer === null) {
                throw new Error('The MP4 was not written');
            }

            return buffer;
        },
        cancel() {
            if (encoder.state !== 'closed') {
                encoder.close();
            }

            void output.cancel();
        }
    };
}

export function mediaPorts(): RecorderPorts<VideoFrame> {
    return {
        clock: {
            now: () => performance.now(),
            sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
        },
        createSurface: surfaceOf,
        openEncoding: encodingOf
    };
}
