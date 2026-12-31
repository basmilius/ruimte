import { expect, test } from 'bun:test';
import { CHROME, FIREFOX, programCandidates } from './locate.ts';

test('Chrome goes before the browsers built on it, for this person as well as for everyone', () => {
    const candidates = programCandidates(CHROME, 'darwin', { HOME: '/Users/me' });
    expect(candidates.slice(0, 2)).toEqual([
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Users/me/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    ]);
    expect(candidates.at(-1)).toContain('Chromium');
});

test('on Linux a browser is looked for along the path', () => {
    expect(programCandidates(CHROME, 'linux', { PATH: '/usr/bin::/snap/bin' })).toContain('/snap/bin/chromium');
    expect(programCandidates(FIREFOX, 'linux', { PATH: '/usr/bin' })).toEqual(['/usr/bin/firefox', '/usr/bin/firefox-esr']);
    expect(programCandidates(CHROME, 'linux', {})).toEqual([]);
});

test('the program of Firefox carries another name than its app', () => {
    expect(programCandidates(FIREFOX, 'darwin', {})[1]).toBe('/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox');
    expect(programCandidates(FIREFOX, 'win32', { PROGRAMFILES: 'C:\\Program Files' })[0]).toBe('C:\\Program Files\\Mozilla Firefox\\firefox.exe');
});
