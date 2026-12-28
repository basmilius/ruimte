import { describe, expect, test } from 'bun:test';
import { STALE_AFTER_MS, staleChecks } from './ui-check-stale.ts';

const ROOT = '/tmp/ruimte-ui-check';
const NOW = 1_800_000_000_000;
const OLD = NOW - STALE_AFTER_MS - 1;
const RECENT = NOW - STALE_AFTER_MS + 1;

describe('staleChecks', () => {
    test('takes an old project with its folder, also when only one of the two is left', () => {
        const projects = [
            { projectId: 'both', folder: `${ROOT}/both`, lastOpenedAt: OLD },
            { projectId: 'gone', folder: `${ROOT}/gone`, lastOpenedAt: OLD }
        ];
        const folders = [
            { folder: `${ROOT}/both`, modifiedAt: OLD },
            { folder: `${ROOT}/empty`, modifiedAt: OLD }
        ];

        expect(staleChecks(ROOT, projects, folders, NOW)).toEqual([
            { folder: `${ROOT}/both`, projectId: 'both' },
            { folder: `${ROOT}/empty`, projectId: null },
            { folder: `${ROOT}/gone`, projectId: 'gone' }
        ]);
    });

    test('keeps a check that was opened or written to recently', () => {
        const projects = [
            { projectId: 'opened', folder: `${ROOT}/opened`, lastOpenedAt: RECENT },
            { projectId: 'written', folder: `${ROOT}/written`, lastOpenedAt: OLD }
        ];
        const folders = [
            { folder: `${ROOT}/opened`, modifiedAt: OLD },
            { folder: `${ROOT}/written`, modifiedAt: RECENT }
        ];

        expect(staleChecks(ROOT, projects, folders, NOW)).toEqual([]);
    });

    test('never touches a project outside the folder of the checks', () => {
        const projects = [
            { projectId: 'real', folder: '/Users/someone/project', lastOpenedAt: OLD },
            { projectId: 'root', folder: ROOT, lastOpenedAt: OLD },
            { projectId: 'nested', folder: `${ROOT}/check/nested`, lastOpenedAt: OLD },
            { projectId: 'sibling', folder: `${ROOT}-other`, lastOpenedAt: OLD }
        ];

        expect(staleChecks(ROOT, projects, [], NOW)).toEqual([]);
    });
});
