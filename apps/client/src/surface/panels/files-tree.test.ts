import { describe, expect, test } from 'bun:test';
import { FileTree as SharedFileTree } from '@adecore/ui';
import { FileTree } from '@pierre/trees';
import type { FsEntry, GitFile } from '@ruimte/contracts';
import { dirnameOf } from '@/paths/file-path';
import {
    LOADING_NAME,
    ancestorDirsOf,
    buildTreeInput,
    checkoutOfPath,
    checkoutStatusEntries,
    compareRows,
    gitStatusEntries,
    isDirectoryPath,
    mentionOf,
    mergeExpanded,
    newlyExpanded,
    repoRowsOf,
    sameEntries,
    treeGitStatus,
    treePathOf,
    withoutClosedBranches
} from './files-tree.ts';

const { directoryHandle, resetExpandedPaths } = SharedFileTree;

const ROOT = '/repo';

function entry(path: string, patch: Partial<FsEntry> = {}): FsEntry {
    return {
        name: path.slice(path.lastIndexOf('/') + 1),
        path,
        kind: 'file',
        size: 0,
        mtime: 0,
        hidden: path.slice(path.lastIndexOf('/') + 1).startsWith('.'),
        ignored: false,
        ...patch
    };
}

function directory(path: string, patch: Partial<FsEntry> = {}): FsEntry {
    return entry(path, { kind: 'directory', size: null, ...patch });
}

describe('paths', () => {
    test('a directory keeps the trailing slash the tree marks it with', () => {
        expect(treePathOf(ROOT, directory('/repo/src'))).toBe('src/');
        expect(treePathOf(ROOT, entry('/repo/README.md'))).toBe('README.md');
        expect(isDirectoryPath('src/')).toBe(true);
        expect(isDirectoryPath('src/index.ts')).toBe(false);
    });
});

describe('ancestorDirsOf', () => {
    test('names every directory on the way to a row, outermost first', () => {
        expect(ancestorDirsOf('src/state/git.ts')).toEqual(['src/', 'src/state/']);
        expect(ancestorDirsOf('src/state/')).toEqual(['src/']);
        expect(ancestorDirsOf('readme.md')).toEqual([]);
    });
});

describe('buildTreeInput', () => {
    const cache = new Map<string, FsEntry[]>([
        [
            ROOT,
            [directory('/repo/src'), directory('/repo/empty'), directory('/repo/node_modules', { ignored: true }), entry('/repo/.env'), entry('/repo/a.ts')]
        ],
        ['/repo/src', [entry('/repo/src/index.ts')]],
        ['/repo/empty', []]
    ]);

    test('lists what is loaded, marks what is not, keeps an empty directory visible and hidden entries for the eye button', () => {
        expect(buildTreeInput(ROOT, cache, false)).toEqual({
            paths: ['src/index.ts', 'empty/', `node_modules/${LOADING_NAME}`, 'a.ts'],
            ignored: ['node_modules/']
        });
        expect(buildTreeInput(ROOT, cache, true).paths).toContain('.env');
    });
});

describe('newlyExpanded', () => {
    test('names only the directories that opened since the last look', () => {
        expect(newlyExpanded(new Set(['src/']), new Set(['src/', 'docs/']))).toEqual(['docs/']);
        expect(newlyExpanded(new Set(['src/']), new Set())).toEqual([]);
    });
});

describe('loading expanded directories', () => {
    const cacheOf = (): Map<string, FsEntry[]> => new Map([[ROOT, [directory('/repo/foo'), directory('/repo/foo_bar'), directory('/repo/foo-bar')]]]);

    const modelOf = (cache: Map<string, FsEntry[]>): FileTree =>
        new FileTree({ paths: buildTreeInput(ROOT, cache, false).paths, initialExpansion: 'closed', flattenEmptyDirectories: false, sort: compareRows });

    test('the first listing keeps a newly opened folder open with custom sorting', () => {
        const cache = cacheOf();
        const model = modelOf(cache);
        directoryHandle(model, 'foo-bar/')!.expand();
        cache.set('/repo/foo-bar', [entry('/repo/foo-bar/index.ts')]);

        resetExpandedPaths(model, buildTreeInput(ROOT, cache, false).paths, new Set(['foo-bar/']));

        expect(directoryHandle(model, 'foo-bar/')!.isExpanded()).toBe(true);
        expect(directoryHandle(model, 'foo/')!.isExpanded()).toBe(false);
        expect(directoryHandle(model, 'foo_bar/')!.isExpanded()).toBe(false);
        expect(model.getVisibleRows(0, model.getVisibleCount()).map((row) => row.path)).toContain('foo-bar/index.ts');
        model.cleanUp();
    });

    test('loading a nested folder preserves both parents and removes the loading row', () => {
        const cache = cacheOf();
        cache.set('/repo/foo-bar', [directory('/repo/foo-bar/nested')]);
        cache.set('/repo/foo-bar/nested', [directory('/repo/foo-bar/nested/deep')]);
        const model = modelOf(cache);
        directoryHandle(model, 'foo-bar/nested/deep/')!.expand();
        cache.set('/repo/foo-bar/nested/deep', [entry('/repo/foo-bar/nested/deep/index.ts')]);

        resetExpandedPaths(model, buildTreeInput(ROOT, cache, false).paths, new Set(['foo-bar/', 'foo-bar/nested/', 'foo-bar/nested/deep/']));

        for (const path of ['foo-bar/', 'foo-bar/nested/', 'foo-bar/nested/deep/']) {
            expect(directoryHandle(model, path)!.isExpanded()).toBe(true);
        }
        const visible = model.getVisibleRows(0, model.getVisibleCount()).map((row) => row.path);
        expect(visible).toContain('foo-bar/nested/deep/index.ts');
        expect(visible).not.toContain(`foo-bar/nested/deep/${LOADING_NAME}`);
        model.cleanUp();
    });
});

describe('withoutClosedBranches', () => {
    test('a closed directory takes what hangs under it along, and an open branch or one the tree has not heard of is left whole', () => {
        const known = new Set(['src/', 'src/state/', 'docs/']);
        expect([...withoutClosedBranches(new Set(['src/state/', 'docs/']), known)]).toEqual(['docs/']);
        expect([...withoutClosedBranches(new Set(['src/', 'src/state/']), known)]).toEqual(['src/', 'src/state/']);
        expect([...withoutClosedBranches(new Set(['lib/deep/']), known)]).toEqual(['lib/deep/']);
    });
});

describe('mergeExpanded', () => {
    test('a directory the tree knows follows the tree, one it has not heard of keeps what was remembered', () => {
        const remembered = new Set(['src/', 'src/state/', 'docs/']);
        const known = new Set(['src/', 'docs/']);
        expect([...mergeExpanded(remembered, new Set(['src/']), known)]).toEqual(['src/', 'src/state/']);
        expect([...mergeExpanded(new Set(), new Set(['docs/']), new Set(['docs/']))]).toEqual(['docs/']);
    });
});

describe('compareRows', () => {
    /* The tree sorts whole paths, so a row is what it says about itself: its segments and whether it ends in a slash. */
    const rows = (...paths: string[]): string[] =>
        [...paths]
            .map((path) => ({ path, isDirectory: path.endsWith('/'), segments: path.replace(/\/$/, '').split('/') }))
            .sort(compareRows)
            .map((row) => row.path);

    test.each([
        ['directories first, then numbers the way a person reads them', ['item10.txt', 'item2.txt', 'src/'], ['src/', 'item2.txt', 'item10.txt']],
        [
            'a directory a file names comes before every file beside it',
            ['a.ts', 'src/index.ts', 'README.md', 'docs/guide.md'],
            ['docs/guide.md', 'src/index.ts', 'a.ts', 'README.md']
        ],
        ['the rule holds at every level', ['src/index.ts', 'src/utils/format.ts'], ['src/utils/format.ts', 'src/index.ts']],
        ['case does not split two names apart', ['banana.ts', 'Apple.ts', 'cherry.ts'], ['Apple.ts', 'banana.ts', 'cherry.ts']]
    ])('%s', (_name, paths, expected) => {
        expect(rows(...paths)).toEqual(expected);
    });
});

describe('dirnameOf', () => {
    test('names the folder a file sits in, whichever separator the daemon uses', () => {
        expect(dirnameOf('/repo/src/index.ts')).toBe('/repo/src');
        expect(dirnameOf('/a.txt')).toBe('/');
        expect(dirnameOf('C:\\repo\\a.ts')).toBe('C:\\repo');
    });
});

function file(path: string, status: string): GitFile {
    return { path, status, state: 'unstaged', added: 0, deleted: 0, binary: false };
}

describe('gitStatusEntries', () => {
    test('names every changed row the way the tree does', () => {
        const entries = gitStatusEntries('/repo', '/repo', [file('src/index.ts', 'M'), file('new.ts', '?'), file('gone.ts', 'D')]);
        expect(entries).toEqual([
            { path: 'src/index.ts', status: 'modified' },
            { path: 'new.ts', status: 'untracked' },
            { path: 'gone.ts', status: 'deleted' }
        ]);
    });

    test('a repository above the folder keeps only what the folder holds', () => {
        const entries = gitStatusEntries('/repo/apps/client', '/repo', [file('apps/client/src/a.ts', 'M'), file('apps/server/b.ts', 'M')]);
        expect(entries).toEqual([{ path: 'src/a.ts', status: 'modified' }]);
    });

    test('a folder outside a repository has nothing to mark', () => {
        expect(gitStatusEntries('/repo', null, [file('a.ts', 'M')])).toEqual([]);
    });

    test('a letter the tree does not know reads as a change', () => {
        expect(treeGitStatus('T')).toBe('modified');
        expect(treeGitStatus('UU')).toBe('modified');
        expect(treeGitStatus('RM')).toBe('renamed');
        expect(treeGitStatus('A')).toBe('added');
    });
});

describe('mentionOf', () => {
    test('a file in the folder is an @ with its path from the folder, spaces and all', () => {
        expect(mentionOf('/work/app', '/work/app/src/main.ts')).toBe('@src/main.ts');
        expect(mentionOf('/work/app/', '/work/app/docs/read me.md')).toBe('@docs/read me.md');
        expect(mentionOf('C:\\work\\app', 'C:\\work\\app\\src\\main.ts')).toBe('@src/main.ts');
    });

    test('nothing outside the folder, for the folder itself, or without one', () => {
        expect(mentionOf('/work/app', '/work/other/main.ts')).toBeNull();
        expect(mentionOf('/work/app', '/work/app')).toBeNull();
        expect(mentionOf(null, '/work/app/main.ts')).toBeNull();
    });
});

describe('a folder listed again', () => {
    const entry = (name: string, mtime = 1): FsEntry => ({ name, path: `/work/${name}`, kind: 'file', size: 1, mtime, hidden: false, ignored: false });

    test('is the same while every entry still reads the same, and differs once an entry came, went or was written', () => {
        expect(sameEntries([entry('a.ts'), entry('b.ts')], [entry('a.ts'), entry('b.ts')])).toBe(true);
        expect(sameEntries([entry('a.ts')], [entry('a.ts'), entry('b.ts')])).toBe(false);
        expect(sameEntries([entry('a.ts')], [entry('b.ts')])).toBe(false);
        expect(sameEntries([entry('a.ts', 1)], [entry('a.ts', 2)])).toBe(false);
    });
});

describe('the checkouts of a tree', () => {
    const outer = { path: '/repo', status: { root: '/repo', files: [file('Makefile', 'M')] } };
    const inner = { path: '/repo/backend', status: { root: '/repo/backend', files: [file('config/feeds.yaml', 'M')] } };
    const unread = { path: '/repo/infra', status: null };

    test('every checkout marks its own files in the rows of the tree', () => {
        expect(checkoutStatusEntries('/repo', [outer, inner, unread])).toEqual([
            { path: 'Makefile', status: 'modified' },
            { path: 'backend/config/feeds.yaml', status: 'modified' }
        ]);
    });

    test('a checkout counts its files from its own path, also when git names its root through a symlink', () => {
        const linked = { path: '/tmp/repo', status: { root: '/private/tmp/repo', files: [file('src/index.ts', 'M')] } };

        expect(checkoutStatusEntries('/tmp/repo', [linked])).toEqual([{ path: 'src/index.ts', status: 'modified' }]);
        expect(checkoutOfPath([linked], '/tmp/repo/src/index.ts')).toBe(linked);
    });

    test('a folder below its repository counts the files from the root git named', () => {
        const corner = { path: '/repo/apps/web', status: { root: '/repo', files: [file('apps/web/a.ts', 'M'), file('Makefile', 'M')] } };

        expect(checkoutStatusEntries('/repo/apps/web', [corner])).toEqual([{ path: 'a.ts', status: 'modified' }]);
    });

    test('a path belongs to the innermost checkout it is in', () => {
        expect(checkoutOfPath([outer, inner], '/repo/backend/config/feeds.yaml')).toBe(inner);
        expect(checkoutOfPath([inner, outer], '/repo/backend/config/feeds.yaml')).toBe(inner);
        expect(checkoutOfPath([outer, inner], '/repo/Makefile')).toBe(outer);
        expect(checkoutOfPath([inner], '/repo/Makefile')).toBeNull();
    });

    test('a checkout below the root is a row of the tree, and the root itself is none', () => {
        expect([...repoRowsOf('/repo', [outer, inner, unread]).entries()]).toEqual([
            ['backend/', inner],
            ['infra/', unread]
        ]);
    });
});
