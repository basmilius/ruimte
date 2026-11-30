import { describe, expect, test } from 'bun:test';
import { nativePath } from './native-path.ts';

describe('nativePath', () => {
    test.each([
        ['C:/x/y', 'win32', 'C:\\x\\y'],
        ['/x/y', 'linux', '/x/y']
    ] as const)('%s on %s is %s', (path, platform, expected) => {
        expect(nativePath(path, platform)).toBe(expected);
    });
});
