import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { folderToOpen } from './folder-to-open.ts';

describe('a folder to open', () => {
    test('starting at ~ is in the home of this machine', () => {
        expect(folderToOpen('~', '/Users/bas')).toBe(resolve('/Users/bas'));
        expect(folderToOpen(' ~/projects/ ', '/Users/bas')).toBe(resolve('/Users/bas/projects'));
    });

    test('a full path is taken as it is, tidied', () => {
        expect(folderToOpen('/srv/app/../site/', '/Users/bas')).toBe(resolve('/srv/site'));
    });

    test('spaces around a pasted path go, unless the folder with those spaces exists', () => {
        const spaced = '/srv/app ';

        expect(folderToOpen(spaced, '/Users/bas', () => false)).toBe(resolve('/srv/app'));
        expect(folderToOpen(spaced, '/Users/bas', (path) => path === resolve(spaced))).toBe(resolve(spaced));
        expect(folderToOpen('~/ notes ', '/Users/bas', (path) => path === resolve('/Users/bas/ notes '))).toBe(resolve('/Users/bas/ notes '));
        expect(folderToOpen(' /srv/app', '/Users/bas', (path) => path === '/srv/app')).toBe(resolve('/srv/app'));
    });

    test('a relative path is refused rather than resolved against the folder the daemon runs in', () => {
        for (const folder of ['projects/testbed', '~bas/testbed']) {
            expect(() => folderToOpen(folder, '/Users/bas')).toThrow('is not a full path');
        }
    });
});
