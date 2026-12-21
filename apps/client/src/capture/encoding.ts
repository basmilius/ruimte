import type { CaptureSize } from '@/canvas-model/capture-size';

/*
 * The H.264 settings of a recording, from its size and cadence. A level too low for the size is refused
 * by the encoder (4.2 at 2560 by 1600 in the spike), so the level is picked from the macroblocks a frame
 * and a second carry, and a higher one is tried when the first is not taken.
 */

interface AvcLevel {
    codec: string;

    // Macroblocks per frame and per second the level carries.
    frame: number;

    second: number;
}

// High profile, levels 4.2, 5.1 and 5.2.
const LEVELS: readonly AvcLevel[] = [
    { codec: 'avc1.64002a', frame: 8_704, second: 522_240 },
    { codec: 'avc1.640033', frame: 36_864, second: 983_040 },
    { codec: 'avc1.640034', frame: 36_864, second: 2_073_600 }
];

// Bits per pixel per frame: 12 Mbit/s for 1080p at 60, which keeps text sharp on a page that scrolls.
const BITS_PER_PIXEL = 0.1;
// A key frame every two seconds, so a player seeks quickly in a short clip.
export const KEY_FRAME_SECONDS = 2;

function macroblocks(size: CaptureSize): number {
    return Math.ceil(size.width / 16) * Math.ceil(size.height / 16);
}

/*
 * The codec strings to try for this size and cadence: the lowest level that carries it first, then the
 * higher ones, then the lower ones last. VideoToolbox took 5.1 for 3840 by 2160 at 60 and wrote 5.2 into
 * the file itself, so a level below is still worth asking before there is no video at all.
 */
export function avcCodecsFor(size: CaptureSize, fps: number): string[] {
    const perFrame = macroblocks(size);
    const found = LEVELS.findIndex((level) => perFrame <= level.frame && perFrame * fps <= level.second);
    const first = found === -1 ? LEVELS.length - 1 : found;

    return [...LEVELS.slice(first), ...LEVELS.slice(0, first).reverse()].map((level) => level.codec);
}

export function bitrateFor(size: CaptureSize, fps: number): number {
    return Math.round(size.width * size.height * fps * BITS_PER_PIXEL);
}

/* Every config worth asking the encoder about, in the order to try them: hardware first. */
export function encoderConfigs(size: CaptureSize, fps: number): VideoEncoderConfig[] {
    const configs: VideoEncoderConfig[] = [];

    for (const hardwareAcceleration of ['prefer-hardware', 'no-preference'] as const) {
        for (const codec of avcCodecsFor(size, fps)) {
            configs.push({
                codec,
                width: size.width,
                height: size.height,
                bitrate: bitrateFor(size, fps),
                framerate: fps,
                hardwareAcceleration,
                latencyMode: 'quality',
                avc: { format: 'avc' }
            });
        }
    }

    return configs;
}

/* The first config the encoder takes, or null when none is: no H.264 encoder, so no video. */
export async function chooseEncoderConfig(
    size: CaptureSize,
    fps: number,
    supports: (config: VideoEncoderConfig) => Promise<boolean>
): Promise<VideoEncoderConfig | null> {
    for (const config of encoderConfigs(size, fps)) {
        if (await supports(config)) {
            return config;
        }
    }

    return null;
}
