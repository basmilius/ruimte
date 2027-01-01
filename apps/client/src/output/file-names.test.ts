import { describe, expect, test } from 'bun:test';
import { distinctNames, zipNameOf } from '@/output/file-names';

describe('distinctNames', () => {
    test('numbers the later ones before their extension, past a name that is taken already', () => {
        const files = ['a/report.md', 'a/report.md', 'a/report (2).md', '.env', '.env', 'b/report.md'].map((name) => ({ name }));

        expect(distinctNames(files)).toEqual(['a/report.md', 'a/report (3).md', 'a/report (2).md', '.env', '.env (2)', 'b/report.md']);
    });
});

describe('zipNameOf', () => {
    test('carries the version and leaves out what a file system refuses', () => {
        expect(zipNameOf({ title: '../Build: web/app?' }, { number: 3 })).toBe('Build web app v3.zip');
        expect(zipNameOf({ title: '///' }, { number: 1 })).toBe('Output v1.zip');
    });
});
