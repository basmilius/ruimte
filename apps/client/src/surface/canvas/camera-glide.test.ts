import { beforeEach, describe, expect, test } from 'bun:test';
import type { Camera } from '@/canvas-model/math';
import { cameraBetween, createCameraGlide, GLIDE_MS, type CameraGlide } from '@/surface/canvas/camera-glide';
import { createManualFrames, type ManualFrames } from '../../../testing/manual-frames';

const FROM: Camera = { x: 0, y: 0, zoom: 1 };
const TO: Camera = { x: -300, y: -100, zoom: 2 };

let frames: ManualFrames;
let camera: Camera;
let time: number;
let glide: CameraGlide;

beforeEach(() => {
    frames = createManualFrames();
    camera = FROM;
    time = 0;
    glide = createCameraGlide(
        {
            read: () => camera,
            write: (next) => {
                camera = next;
            }
        },
        frames.clock,
        () => time
    );
});

describe('cameraBetween', () => {
    test('keeps one point of the surface in place all the way', () => {
        // The point that both cameras show at the same place on screen.
        const fixed = { x: 300, y: 100 };

        for (const share of [0.25, 0.5, 0.75]) {
            const between = cameraBetween(FROM, TO, share);

            expect(between.zoom).toBeCloseTo(2 ** share);
            expect(fixed.x * between.zoom + between.x).toBeCloseTo(fixed.x);
            expect(fixed.y * between.zoom + between.y).toBeCloseTo(fixed.y);
        }
    });

    test('moves in a straight line where the zoom stays the same', () => {
        expect(cameraBetween(FROM, { x: 80, y: 40, zoom: 1 }, 0.5)).toEqual({ x: 40, y: 20, zoom: 1 });
    });
});

describe('createCameraGlide', () => {
    test('lands exactly on the target and asks for no more frames', () => {
        glide.to(TO);
        time = GLIDE_MS / 2;
        frames.tick();
        expect(camera.zoom).toBeGreaterThan(1);
        expect(camera.zoom).toBeLessThan(2);

        time = GLIDE_MS;
        frames.tick();
        expect(camera).toBe(TO);
        expect(frames.pending()).toBe(0);
    });

    test('gives way to anything else that moves the camera', () => {
        const elsewhere: Camera = { x: 5, y: 5, zoom: 3 };
        glide.to(TO);
        time = GLIDE_MS / 2;
        frames.tick();
        camera = elsewhere;
        time = GLIDE_MS;
        frames.tick();

        expect(camera).toBe(elsewhere);
        expect(frames.pending()).toBe(0);
    });
});
