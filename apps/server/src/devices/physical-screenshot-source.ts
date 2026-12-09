import { Buffer } from 'node:buffer';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { wait } from '@adecore/utils/async';
import type { DeviceInput, LiveStreamFrame } from '@ruimte/contracts';
import { z } from 'zod';
import { runCommand } from './command.ts';
import { DeviceError } from './device-error.ts';
import { type DeviceSource } from './manager.ts';

export interface PhysicalPngFingerprint {
    width: number;
    height: number;
    byteLength: number;
    sha256: Uint8Array;
}

export interface PhysicalCaptureState {
    lastPng: PhysicalPngFingerprint | null;
}

export type PhysicalFrameCapture = (
    deviceId: string,
    sequence: number,
    directory: string,
    signal: AbortSignal,
    state?: PhysicalCaptureState
) => Promise<LiveStreamFrame | null>;

export interface PhysicalFrameOps {
    capturePng(deviceId: string, png: string, signal?: AbortSignal): Promise<{ width: number; height: number }>;
    convertToJpeg(png: string, jpeg: string, signal?: AbortSignal): Promise<void>;
}

const FRAME_PAUSE_MS = 250;
const RETRY_PAUSE_MS = 1_000;

const CaptureResultSchema = z.object({
    result: z.object({
        width: z.number().int().positive(),
        height: z.number().int().positive()
    })
});

function fingerprintPng(width: number, height: number, bytes: Uint8Array): PhysicalPngFingerprint {
    return {
        width,
        height,
        byteLength: bytes.byteLength,
        sha256: new Bun.CryptoHasher('sha256').update(bytes).digest()
    };
}

function sameFingerprint(left: PhysicalPngFingerprint, right: PhysicalPngFingerprint): boolean {
    return (
        left.width === right.width && left.height === right.height && left.byteLength === right.byteLength && Buffer.compare(left.sha256, right.sha256) === 0
    );
}

async function capturePng(deviceId: string, png: string, signal?: AbortSignal): Promise<{ width: number; height: number }> {
    const captured = await runCommand(
        [
            '/usr/bin/xcrun',
            'devicectl',
            'device',
            'capture',
            'screenshot',
            '--device',
            deviceId,
            '--destination',
            png,
            '--json-output',
            '-',
            '--omit-deprecated-fields-in-json',
            '--quiet',
            '--timeout',
            '10'
        ],
        signal
    );
    if (captured.exitCode !== 0) {
        throw new DeviceError('device-capture-failed', captured.stderr.trim() || 'devicectl could not capture the device screen');
    }
    try {
        return CaptureResultSchema.parse(JSON.parse(captured.stdout)).result;
    } catch {
        throw new DeviceError('invalid-devicectl-output', 'devicectl returned screenshot details Ruimte could not read');
    }
}

async function convertPngToJpeg(png: string, jpeg: string, signal?: AbortSignal): Promise<void> {
    await rm(jpeg, { force: true });
    const converted = await runCommand(['/usr/bin/sips', '-s', 'format', 'jpeg', '-s', 'formatOptions', '75', png, '--out', jpeg], signal);

    if (converted.exitCode !== 0) {
        throw new DeviceError('device-capture-failed', converted.stderr.trim() || 'The physical device screenshot could not be converted');
    }
}

const DEFAULT_FRAME_OPS: PhysicalFrameOps = {
    capturePng,
    convertToJpeg: convertPngToJpeg
};

export async function capturePhysicalFrame(
    deviceId: string,
    sequence: number,
    directory: string,
    signal: AbortSignal,
    state?: PhysicalCaptureState,
    ops: PhysicalFrameOps = DEFAULT_FRAME_OPS
): Promise<LiveStreamFrame | null> {
    const png = join(directory, 'screen.png');
    const jpeg = join(directory, 'screen.jpeg');
    const dimensions = await ops.capturePng(deviceId, png, signal);
    const pngBytes = new Uint8Array(await Bun.file(png).arrayBuffer());
    const fingerprint = fingerprintPng(dimensions.width, dimensions.height, pngBytes);

    if (state?.lastPng !== null && state?.lastPng !== undefined && sameFingerprint(state.lastPng, fingerprint)) {
        return null;
    }

    await ops.convertToJpeg(png, jpeg, signal);
    const data = new Uint8Array(await Bun.file(jpeg).arrayBuffer());

    if (state) {
        state.lastPng = fingerprint;
    }

    return { sequence, width: dimensions.width, height: dimensions.height, data };
}

export type PhysicalScreenshot = (deviceId: string) => Promise<Uint8Array>;

export type Pause = (ms: number, signal: AbortSignal) => Promise<void>;

/* One png of the screen at the phone's own resolution, for an agent, beside whatever preview runs. */
export async function capturePhysicalScreenshot(deviceId: string): Promise<Uint8Array> {
    const directory = await mkdtemp(join(tmpdir(), 'ruimte-ios-device-shot-'));
    try {
        const png = join(directory, 'screen.png');
        await capturePng(deviceId, png);
        return new Uint8Array(await Bun.file(png).arrayBuffer());
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

export class PhysicalScreenshotSource implements DeviceSource {
    private readonly capture: PhysicalFrameCapture;
    private readonly deviceId: string;
    private readonly pause: Pause;
    private controller: AbortController | null = null;
    private directory: string | null = null;
    private sequence = 0;
    private task: Promise<void> | null = null;

    constructor(deviceId: string, capture: PhysicalFrameCapture = capturePhysicalFrame, pause: Pause = wait) {
        this.deviceId = deviceId;
        this.capture = capture;
        this.pause = pause;
    }

    async start(publish: (frame: LiveStreamFrame) => void): Promise<void> {
        if (this.controller !== null) {
            throw new DeviceError('device-helper-running', 'The physical device preview is already running');
        }

        const controller = new AbortController();
        const directory = await mkdtemp(join(tmpdir(), 'ruimte-ios-device-'));
        const state: PhysicalCaptureState = { lastPng: null };
        this.controller = controller;
        this.directory = directory;

        try {
            const first = await this.next(directory, controller.signal, state);

            if (first !== null) {
                publish(first);
            }
        } catch (error) {
            this.controller = null;
            this.directory = null;
            await rm(directory, { recursive: true, force: true });
            throw error;
        }

        this.task = this.captureLoop(directory, controller.signal, state, publish);
    }

    async stop(): Promise<void> {
        const controller = this.controller;
        const directory = this.directory;
        if (controller === null) {
            return;
        }
        this.controller = null;
        this.directory = null;
        controller.abort();
        await this.task?.catch(() => undefined);
        this.task = null;
        if (directory) {
            await rm(directory, { recursive: true, force: true });
        }
    }

    input(_input: DeviceInput): never {
        throw new DeviceError('device-input-unavailable', 'Physical iOS devices are read-only');
    }

    private async captureLoop(directory: string, signal: AbortSignal, state: PhysicalCaptureState, publish: (frame: LiveStreamFrame) => void): Promise<void> {
        while (!signal.aborted) {
            await this.pause(FRAME_PAUSE_MS, signal);

            if (signal.aborted) {
                return;
            }

            try {
                const frame = await this.next(directory, signal, state);

                if (frame !== null && !signal.aborted) {
                    publish(frame);
                }
            } catch {
                if (!signal.aborted) {
                    await this.pause(RETRY_PAUSE_MS, signal);
                }
            }
        }
    }

    private async next(directory: string, signal: AbortSignal, state: PhysicalCaptureState): Promise<LiveStreamFrame | null> {
        const frame = await this.capture(this.deviceId, this.sequence, directory, signal, state);

        if (frame !== null) {
            this.sequence = (this.sequence + 1) >>> 0;
        }

        return frame;
    }
}
