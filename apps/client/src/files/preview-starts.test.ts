import { expect, test } from 'bun:test';
import { createPreviewStarts } from './preview-starts';

test('the first preview starts immediately and the others a few at a time on the frames after it', () => {
    const frames: Array<() => void> = [];
    const start = createPreviewStarts((frame) => frames.push(frame), 2);
    const opened: string[] = [];

    start(() => opened.push('first'));
    const cancel = start(() => opened.push('gone'));
    start(() => opened.push('second'));
    start(() => opened.push('third'));
    start(() => opened.push('fourth'));
    cancel();
    expect(opened).toEqual(['first']);

    frames.shift()!();
    expect(opened).toEqual(['first', 'second', 'third']);
    frames.shift()!();
    expect(opened).toEqual(['first', 'second', 'third', 'fourth']);

    frames.shift()!();
    expect(frames).toHaveLength(0);
    start(() => opened.push('later'));
    expect(opened.at(-1)).toBe('later');
});
