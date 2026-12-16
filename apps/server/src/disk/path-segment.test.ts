import { describe, expect, test } from 'bun:test';
import { isPathSegment } from './path-segment.ts';

describe('isPathSegment', () => {
    test('accepts the ids and names this machine makes', () => {
        for (const value of ['chat-1a2b3c', '.env']) {
            expect(isPathSegment(value)).toBe(true);
        }
    });

    test('refuses anything that leaves the folder or names none', () => {
        for (const value of ['', '.', '..', 'a/b', 'a\\b', 'a\0b', 'x..y']) {
            expect(isPathSegment(value)).toBe(false);
        }
    });
});
