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
    });

    test('differs from the others by more than its case or the way an accent is written', () => {
        expect(named('Report.md', 'report.md', 'caf\u00e9.txt', 'cafe\u0301.txt')).toEqual([
            'Report.md',
            'report (2).md',
            'caf\u00e9.txt',
            'cafe\u0301 (2).txt'
        ]);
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
});
