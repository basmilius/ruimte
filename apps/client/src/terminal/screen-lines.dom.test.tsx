import { expect, test } from 'bun:test';
import { lastLinesOfScreen } from '@/terminal/screen-lines';

test('the last lines of a screen have no colors or empty rows at the end, and a wrapped line is one line', async () => {
    const screen = 'one\r\ntwo\r\n\x1b[31ma line that is longer than the grid\x1b[0m\r\n12%\r100%\r\n\r\n';

    expect(await lastLinesOfScreen({ screen, cols: 10, rows: 4 }, 3)).toEqual(['two', 'a line that is longer than the grid', '100%']);
    expect(await lastLinesOfScreen({ screen: '', cols: 10, rows: 4 }, 3)).toEqual([]);
});
