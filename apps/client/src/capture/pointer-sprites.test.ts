import { describe, expect, test } from 'bun:test';
import { drawPointer, type PointerContext, pointerSprite } from './pointer-sprites';

function recordingContext(): { context: PointerContext; calls: string[] } {
    const calls: string[] = [];

    const context = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        save: () => calls.push('save'),
        restore: () => calls.push('restore'),
        translate: (x: number, y: number) => calls.push(`translate ${x} ${y}`),
        scale: (x: number, y: number) => calls.push(`scale ${x} ${y}`),
        beginPath: () => calls.push('beginPath'),
        moveTo: (x: number, y: number) => calls.push(`moveTo ${x} ${y}`),
        lineTo: () => calls.push('lineTo'),
        closePath: () => calls.push('closePath'),
        fill: () => calls.push('fill'),
        stroke: () => calls.push('stroke'),
        arc: () => calls.push('arc')
    };

    return { context: context as unknown as PointerContext, calls };
}

describe('pointerSprite', () => {
    test('reads the hand and the text bar from Chromium cursor types', () => {
        expect(pointerSprite('hand')).toBe('hand');
        expect(pointerSprite('text')).toBe('text');
        expect(pointerSprite('vertical-text')).toBe('text');
    });

    test('draws every other shape as the arrow, also Chromium pointer', () => {
        for (const cursor of ['pointer', 'default', 'crosshair', 'wait', 'e-resize', 'custom', '']) {
            expect(pointerSprite(cursor)).toBe('arrow');
        }
    });
});

describe('drawPointer', () => {
    test('puts the hot spot at the point and scales to the source', () => {
        const { context, calls } = recordingContext();
        drawPointer(context, 'pointer', 120, 80, 2, false);
        expect(calls.slice(0, 3)).toEqual(['save', 'translate 120 80', 'scale 2 2']);
        expect(calls).toContain('moveTo 0 0');
        expect(calls.at(-1)).toBe('restore');
        expect(calls).not.toContain('arc');
    });

    test('fills the arrow and the hand over their outline', () => {
        for (const cursor of ['pointer', 'hand']) {
            const { context, calls: drawn } = recordingContext();
            drawPointer(context, cursor, 0, 0, 1, false);
            expect(drawn.indexOf('stroke')).toBeLessThan(drawn.indexOf('fill'));
            expect(drawn.filter((call) => call === 'closePath')).toHaveLength(1);
        }
    });

    test('strokes the text bar as three open lines, outline then ink', () => {
        const { context, calls } = recordingContext();
        drawPointer(context, 'text', 10, 10, 1, false);
        expect(calls.filter((call) => call === 'stroke')).toHaveLength(6);
        expect(calls).not.toContain('fill');
        expect(calls).not.toContain('closePath');
    });

    test('shows a press as a disc under the tip', () => {
        const { context, calls } = recordingContext();
        drawPointer(context, 'hand', 10, 10, 1, true);
        expect(calls.indexOf('arc')).toBeGreaterThan(-1);
        expect(calls.indexOf('arc')).toBeLessThan(calls.indexOf('closePath'));
    });
});
