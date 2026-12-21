import { describe, expect, test } from 'bun:test';
import { captureFrameSize } from '@/canvas-model/capture-size';
import { avcCodecsFor, bitrateFor, chooseEncoderConfig, encoderConfigs } from './encoding';

const HD = captureFrameSize(960, 540, 2);
const NODE = captureFrameSize(1278, 722, 2);
const WIDE = captureFrameSize(1280, 800, 2);
const UHD = captureFrameSize(1920, 1080, 2);

describe('avcCodecsFor', () => {
    test('picks the level the spike saw VideoToolbox write', () => {
        expect(avcCodecsFor(HD, 60)[0]).toBe('avc1.64002a');
        expect(avcCodecsFor(NODE, 60)[0]).toBe('avc1.640033');
        expect(avcCodecsFor(WIDE, 60)[0]).toBe('avc1.640033');
        expect(avcCodecsFor(UHD, 60)[0]).toBe('avc1.640034');
    });

    test('a lower cadence fits a lower level', () => {
        expect(avcCodecsFor(UHD, 30)[0]).toBe('avc1.640033');
    });

    test('tries the higher levels next and the lower ones last', () => {
        expect(avcCodecsFor(HD, 60)).toEqual(['avc1.64002a', 'avc1.640033', 'avc1.640034']);
        expect(avcCodecsFor(UHD, 60)).toEqual(['avc1.640034', 'avc1.640033', 'avc1.64002a']);
    });
});

describe('encoderConfigs', () => {
    test('asks for the frame size, the cadence and a bitrate from both', () => {
        const [first] = encoderConfigs(HD, 60);

        expect(first).toMatchObject({
            width: 1920,
            height: 1080,
            framerate: 60,
            bitrate: bitrateFor(HD, 60),
            hardwareAcceleration: 'prefer-hardware',
            avc: { format: 'avc' }
        });
        expect(bitrateFor(HD, 60)).toBe(12_441_600);
        expect(bitrateFor(HD, 30)).toBe(bitrateFor(HD, 60) / 2);
    });

    test('tries hardware for every level before software', () => {
        const order = encoderConfigs(HD, 60).map((config) => config.hardwareAcceleration);
        expect(order).toEqual(['prefer-hardware', 'prefer-hardware', 'prefer-hardware', 'no-preference', 'no-preference', 'no-preference']);
    });
});

describe('chooseEncoderConfig', () => {
    test('takes the first config the encoder supports', async () => {
        const asked: string[] = [];

        const config = await chooseEncoderConfig(UHD, 60, async (candidate) => {
            asked.push(candidate.codec);

            return candidate.codec === 'avc1.640033';
        });

        expect(config?.codec).toBe('avc1.640033');
        expect(asked).toEqual(['avc1.640034', 'avc1.640033']);
    });

    test('is null without any H.264 encoder', async () => {
        expect(await chooseEncoderConfig(HD, 60, async () => false)).toBeNull();
    });
});
