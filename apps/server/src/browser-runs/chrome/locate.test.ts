import { expect, test } from 'bun:test';
import { chromeCandidates } from './locate.ts';

test('Chrome goes before the browsers built on it, for this person as well as for everyone', () => {
    const candidates = chromeCandidates('darwin', { HOME: '/Users/me' });
    expect(candidates.slice(0, 2)).toEqual([
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    ]);
    expect(candidates.at(-1)).toContain('Chromium');
});

test('on Linux it is looked for along the path', () => {
    expect(chromeCandidates('linux', { PATH: '/usr/bin::/snap/bin' })).toContain('/snap/bin/chromium');
    expect(chromeCandidates('linux', {})).toEqual([]);
});
