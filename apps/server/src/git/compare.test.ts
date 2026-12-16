import { describe, expect, test } from 'bun:test';
import { mergeBaseFrom } from './compare.ts';

describe('mergeBaseFrom', () => {
    test('says the read failed instead of claiming there is no ancestor', () => {
        expect(() => mergeBaseFrom({ code: 128, stdout: '' })).toThrow('Could not read the merge base');
        expect(() => mergeBaseFrom({ code: 137, stdout: '' })).toThrow('Could not read the merge base');
    });
});
