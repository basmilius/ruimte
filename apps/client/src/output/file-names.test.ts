import { describe, expect, test } from 'bun:test';
import { distinctNames, zipNameOf } from '@/output/file-names';

describe('distinctNames', () => {
    test('numbers the later ones before their extension, past a name that is taken already', () => {
        const files = ['a/report.md', 'a/report.md', 'a/report (2).md', '.env', '.env', 'b/report.md'].map((name) => ({ name }));

        expect(distinctNames(files)).toEqual(['a/report.md', 'a/report (3).md', 'a/report (2).md', '.env', '.env (2)', 'b/report.md']);
    });
});

describe('a name in a zip', () => {
    function named(...names: string[]): string[] {
        return distinctNames(names.map((name) => ({ name })));
    }

    test('never leaves the folder the zip is unpacked in', () => {
        expect(named('../../.bashrc', '/etc/evil', '..\\..\\evil.cmd', 'C:/reports/result.csv', 'a/./b.txt', '..')).toEqual([
            '.bashrc',
            'evil',
            'evil.cmd',
            'result.csv',
            'b.txt',
            'File'
        ]);
    });

    test('holds nothing Windows refuses', () => {
        expect(named('logs/12:30?.txt', 'docs./end. ')).toEqual(['logs/12_30_.txt', 'docs/end']);
        expect(named('aux.txt', 'NUL', 'com1/auxiliary.md')).toEqual(['_aux.txt', '_NUL', '_com1/auxiliary.md']);
    });

    test('differs from the others by more than its case or the way an accent is written', () => {
        expect(named('Report.md', 'report.md', 'caf\u00e9.txt', 'cafe\u0301.txt')).toEqual([
            'Report.md',
            'report (2).md',
            'caf\u00e9.txt',
            'cafe\u0301 (2).txt'
        ]);
    });

    test('leaves a file its own name when the changed name of another is the same', () => {
        expect(named('a??.txt', 'a_.txt')).toEqual(['a_ (2).txt', 'a_.txt']);
    });

    test('is not the name of a folder beside it', () => {
        expect(named('data', 'data/report.csv', 'docs', 'Docs/a.md')).toEqual(['data (2)', 'data/report.csv', 'docs (2)', 'Docs/a.md']);
    });
});

describe('zipNameOf', () => {
    test('carries the version and leaves out what a file system refuses', () => {
        expect(zipNameOf({ title: '../Build: web/app?' }, { number: 3 })).toBe('Build web app v3.zip');
        expect(zipNameOf({ title: '///' }, { number: 1 })).toBe('Output v1.zip');
    });

    test('fits in a file name whatever the title is written in', () => {
        expect(zipNameOf({ title: '報'.repeat(200) }, { number: 1 })).toBe(`${'報'.repeat(66)} v1.zip`);
    });
});
