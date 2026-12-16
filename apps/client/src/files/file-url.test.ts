import { describe, expect, test } from 'bun:test';
import { localFileUrl } from './file-url.ts';

describe('localFileUrl', () => {
    test('encodes each segment, so what would end the path stays part of it', () => {
        expect(localFileUrl('/Users/bas/site/index.html')).toBe('file:///Users/bas/site/index.html');
        expect(localFileUrl('/tmp/notes #2/what?.html')).toBe('file:///tmp/notes%20%232/what%3F.html');
    });

    test('a windows path gets the root the url needs', () => {
        expect(localFileUrl('C:\\Users\\bas\\my site\\index.html')).toBe('file:///C%3A/Users/bas/my%20site/index.html');
    });
});
