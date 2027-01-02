import { describe, expect, test } from 'bun:test';
import { withRelease } from '../shared/changelog';
import { drawRelease, withPicture } from '../shared/diagram';
import { draftNotes, pushCommands, readChange, suggestVersion, tagFor, versionNames } from '../shared/release';
import { commitOf } from './fake-git';

const release = { version: '1.3.0', date: '2026-12-23', notes: '### Fixes\n\n- One' };

describe('versions', () => {
    test('are read from tags and branches, the highest first, without the remote copy of a local branch', () => {
        const names = ['main', 'v1.9.0', 'v1.10.0-beta.2', 'v1.10.0-beta.10', 'app@1.10.0', 'release/1.8.0', 'origin/release/1.8.0', 'feat/search'];

        expect(versionNames(names)).toEqual(['app@1.10.0', 'v1.10.0-beta.10', 'v1.10.0-beta.2', 'v1.9.0', 'release/1.8.0']);
    });

    test.each([
        ['v1.2.3', 'fix: a', '1.2.4'],
        ['v1.2.3', 'feat: a', '1.3.0'],
        ['v1.2.3', 'feat!: a', '2.0.0'],
        ['v0.2.3', 'feat(api)!: a', '0.3.0'],
        ['v2.0.0-rc.1', 'feat: a', '2.0.0'],
        [null, 'feat: a', '0.1.0']
    ])('after %p a "%s" suggests %s', (since, subject, version) => {
        expect(suggestVersion(since, [readChange(commitOf('a', subject))])).toBe(version);
    });

    test.each([
        ['v1.2.0', 'v1.3.0'],
        ['1.2.0', '1.3.0'],
        ['app@1.2.0', 'app@1.3.0'],
        ['release/1.2.0', 'v1.3.0'],
        [null, 'v1.3.0']
    ])('a tag follows the way %p was written', (since, tag) => {
        expect(tagFor(since, '1.3.0')).toBe(tag);
    });
});

test('notes group the commits and leave housekeeping and merges out', () => {
    const subjects = ['feat(search): find in files', 'refactor!: drop the old flag', 'chore: bump', 'Merge branch main', 'Tidy up'];

    expect(draftNotes(subjects.map((subject, i) => readChange(commitOf(`h${i}`, subject))))).toBe(
        ['### Breaking changes\n\n- Drop the old flag (h1)', '### Features\n\n- **search:** Find in files (h0)', '### Other changes\n\n- Tidy up (h4)'].join(
            '\n\n'
        )
    );
});

describe('the changelog', () => {
    test('gets a new section above the last version and under what is unreleased', () => {
        const before = '# Changelog\n\n## [Unreleased]\n\n- Soon\n\n## [1.2.0] - 2026-01-01\n\n- Old\n';

        expect(withRelease(before, release)).toBe(
            '# Changelog\n\n## [Unreleased]\n\n- Soon\n\n## 1.3.0 (2026-12-23)\n\n### Fixes\n\n- One\n\n## [1.2.0] - 2026-01-01\n\n- Old\n'
        );
    });

    test('holds a version once, also after a second write with a heading and a fence in the notes', () => {
        const notes = '## Fixes\n\n```sh\n## no heading\n```';
        const once = withRelease('', { ...release, notes });

        expect(once).toBe('# Changelog\n\n## 1.3.0 (2026-12-23)\n\n### Fixes\n\n```sh\n## no heading\n```\n');
        expect(withRelease(once, { ...release, notes })).toBe(once);
    });

    test('keeps the line endings of the file', () => {
        expect(withRelease('# Changelog\r\n', release)).toBe('# Changelog\r\n\r\n## 1.3.0 (2026-12-23)\r\n\r\n### Fixes\r\n\r\n- One\r\n');
    });
});

test('the push commands quote a branch name a shell would read', () => {
    expect(pushCommands({ hash: 'abc', branch: "it's $(x)", releaseBranch: 'release/1.3.0', upstream: 'fork/main', tag: 'v1.3.0' })).toBe(
        String.raw`git tag v1.3.0 abc
git push fork 'it'\''s $(x)' release/1.3.0 v1.3.0`
    );
});

test('a new picture leaves what the person moved and added in the diagram', () => {
    const picture = drawRelease({ title: 'Release', since: 'v1.2.0', commits: '3', done: ['notes'], label: (step) => step, details: {} });

    const drawn = withPicture(
        {
            rev: 4,
            title: 'Old',
            direction: 'down',
            nodes: [
                { id: 'notes', label: 'Old', pos: [5, 6] },
                { id: 'mail', label: 'Mail' }
            ],
            groups: [],
            edges: [{ from: 'push', to: 'mail' }]
        },
        picture
    );

    expect(drawn).toMatchObject({ rev: 4, title: 'Release', direction: 'down' });
    expect(drawn.nodes.find((node) => node.id === 'notes')).toMatchObject({ tone: 'green', pos: [5, 6] });
    expect(drawn.nodes.find((node) => node.id === 'changelog')?.tone).toBe('accent');
    expect(drawn.nodes.at(-1)).toEqual({ id: 'mail', label: 'Mail' });
    expect(drawn.edges).toContainEqual({ from: 'push', to: 'mail' });
});
