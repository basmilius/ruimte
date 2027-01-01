import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { isWithin } from '@adecore/utils/path';
import type { GitRepo, WorktreeSet } from '@ruimte/contracts';
import { counterpartOf, worktreePlaceOf, type PlaceCheckouts } from './worktree-place.ts';

const MAINS: Record<string, string> = { '/wt/fix': '/repo', '/repo': '/repo', '/work/api': '/work/api', '/other': '/other', '/wt/other': '/other' };

const SET = {
    path: '/sets/fix',
    branch: 'fix',
    members: [{ main: '/work/api', path: '/sets/fix/api' }],
    skipped: []
} as unknown as WorktreeSet;

const checkouts: PlaceCheckouts = {
    setOf: async (path) => (isWithin(SET.path, path) ? SET : null),
    repos: async (folder) => (folder === '/work' ? [{ path: '/work/api', label: 'api' } as GitRepo] : []),
    checkoutOf: async (path) => {
        const root = Object.keys(MAINS).find((candidate) => isWithin(candidate, path));

        return root === undefined ? null : { root, main: MAINS[root]! };
    }
};

describe('a worktree beside its project', () => {
    test('finds a path of a project that is a folder inside its repository', async () => {
        const place = (await worktreePlaceOf(checkouts, '/repo/apps/web', '/wt/fix/apps/web'))!;

        expect(place.path).toBe('/wt/fix');
        expect(await counterpartOf(place, '/repo/apps/web/data/app.db')).toBe(join('/wt/fix/apps/web/data/app.db'));
        expect(await counterpartOf(place, '/elsewhere/app.db')).toBeNull();
    });

    test('finds a path of a repository in a worktree set, and one beside it', async () => {
        const place = (await worktreePlaceOf(checkouts, '/work', '/sets/fix/api'))!;

        expect(await counterpartOf(place, '/work/api/app.db')).toBe(join('/sets/fix/api/app.db'));
        expect(await counterpartOf(place, '/work/notes.db')).toBe(join('/sets/fix/notes.db'));
    });

    test('is nothing in a main checkout, outside git or for another repository', async () => {
        expect(await worktreePlaceOf(checkouts, '/repo', '/repo/apps')).toBeNull();
        expect(await worktreePlaceOf(checkouts, '/repo', '/tmp')).toBeNull();
        expect(await worktreePlaceOf(checkouts, '/repo', '/wt/other')).toBeNull();
    });
});
