import { describe, expect, test } from 'bun:test';
import { join, resolve } from 'node:path';
import type { GitStatus } from '@ruimte/contracts';
import { movesStatus, statusRefs, type GitLayout } from './checkout-paths.ts';

const common = resolve('/work/repo/.git');
const main: GitLayout = { gitDir: common, commonDir: common };
const linked: GitLayout = { gitDir: join(common, 'worktrees', 'feature'), commonDir: common };

const status: GitStatus = {
    repo: true,
    root: resolve('/work/repo'),
    branch: 'main',
    detached: false,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
    base: 'origin/main',
    mergeBase: null,
    files: [],
    truncated: false,
    live: true
};
const mainRefs = statusRefs(status);
const featureRefs = statusRefs({ ...status, branch: 'feature', upstream: null });

function at(...names: string[]): string {
    return join(common, ...names);
}

describe('statusRefs', () => {
    test('names the branch, the refs its upstream and base may be, and where the base comes from', () => {
        expect([...mainRefs].sort()).toEqual([
            'refs/heads/main',
            'refs/heads/origin/main',
            'refs/origin/main',
            'refs/remotes/origin/HEAD',
            'refs/remotes/origin/main',
            'refs/remotes/origin/main/HEAD',
            'refs/tags/origin/main'
        ]);
    });

    test('names every base candidate while there is no base', () => {
        expect(statusRefs({ ...status, upstream: null, base: null })).toEqual(
            new Set(['refs/heads/main', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/master'])
        );
    });
});

describe('movesStatus', () => {
    test.each([
        ['another worktree', at('worktrees', 'other', 'HEAD')],
        ['another worktree', at('worktrees', 'other', 'index')],
        ['another branch', at('refs', 'heads', 'other')],
        ['a reflog', at('logs', 'refs', 'heads', 'main')],
        ['a fetch result', at('FETCH_HEAD')],
        ['a tag', at('refs', 'tags', 'v1')],
        ['an object', at('objects', 'ab', 'cdef')],
        ['a lock', at('refs', 'heads', 'main.lock')]
    ])('the main checkout leaves %s alone: %s', (_what, path) => {
        expect(movesStatus(path, main, mainRefs)).toBe(false);
    });

    test.each([
        ['its HEAD', at('HEAD')],
        ['its index', at('index')],
        ['its merge', at('MERGE_HEAD')],
        ['its branch', at('refs', 'heads', 'main')],
        ['its upstream', at('refs', 'remotes', 'origin', 'main')],
        ['the remote default', at('refs', 'remotes', 'origin', 'HEAD')],
        ['a folder above its refs', at('refs', 'remotes')],
        ['the packed refs', at('packed-refs')],
        ['the config', at('config')],
        ['the excludes', at('info', 'exclude')],
        ['the git folder itself', common]
    ])('the main checkout reads again for %s: %s', (_what, path) => {
        expect(movesStatus(path, main, mainRefs)).toBe(true);
    });

    test.each([
        ['the main checkout HEAD', at('HEAD')],
        ['the main checkout index', at('index')],
        ['the main checkout per-worktree config', at('config.worktree')],
        ['a branch it does not follow', at('refs', 'heads', 'other')],
        ['another worktree', at('worktrees', 'other', 'index')],
        ['its own reflog', at('worktrees', 'feature', 'logs', 'HEAD')]
    ])('a linked checkout leaves %s alone: %s', (_what, path) => {
        expect(movesStatus(path, linked, featureRefs)).toBe(false);
    });

    test.each([
        ['its HEAD', at('worktrees', 'feature', 'HEAD')],
        ['its index', at('worktrees', 'feature', 'index')],
        ['its rebase', at('worktrees', 'feature', 'rebase-merge', 'done')],
        ['the folder that holds its own', at('worktrees')],
        ['its branch', at('refs', 'heads', 'feature')],
        ['its base', at('refs', 'remotes', 'origin', 'main')],
        ['the packed refs', at('packed-refs')],
        ['the config', at('config')]
    ])('a linked checkout reads again for %s: %s', (_what, path) => {
        expect(movesStatus(path, linked, featureRefs)).toBe(true);
    });

    test('every ref counts while no status named them yet, and everything while the layout is unknown', () => {
        expect(movesStatus(at('refs', 'heads', 'other'), main, null)).toBe(true);
        expect(movesStatus(at('worktrees', 'other', 'HEAD'), null, mainRefs)).toBe(true);
    });
});
