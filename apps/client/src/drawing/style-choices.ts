import type { DrawingStyle } from '@/state/drawing';

/* A width is a number on the wire, so the row carries the name its label is keyed on. */
export const STROKE_WIDTHS: ReadonlyArray<{ value: DrawingStyle['strokeWidth']; key: string }> = [
    { value: 1, key: 'thin' },
    { value: 2, key: 'medium' },
    { value: 4, key: 'bold' }
];

export const STROKE_STYLES: ReadonlyArray<DrawingStyle['strokeStyle']> = ['solid', 'dashed', 'dotted'];

/* The same steps in a drawing and on a canvas, so a label and a written word can be set to match. */
export const TEXT_SIZES: readonly number[] = [16, 20, 28, 36, 48, 64, 96];
