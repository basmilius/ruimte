import { describe, expect, test } from 'bun:test';
import { findRanges } from './dom-text';

function found(html: string, pattern: RegExp): string[] {
    const root = document.createElement('div');
    root.innerHTML = html;

    return findRanges(root, pattern).map((range) => range.toString());
}

describe('the text of rendered elements', () => {
    test('keeps a summary apart from the text after it', () => {
        const html = '<details><summary>More</summary>Details</details>';
        expect(found(html, /\bDetails\b/g)).toEqual(['Details']);
        expect(found(html, /reDet/g)).toEqual([]);
    });

    test('keeps the end of a block apart from the text after it, and joins inline elements', () => {
        expect(found('<ul><li>a<ul><li>b</li></ul>tail</li></ul>', /btail/g)).toEqual([]);
        expect(found('<p><strong>side</strong>bar</p>', /sidebar/g)).toEqual(['sidebar']);
    });
});
