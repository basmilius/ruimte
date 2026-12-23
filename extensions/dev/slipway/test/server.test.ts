import { describe, expect, test } from 'bun:test';
import { createTestServer } from '@ruimte/extension/testing';
import type server from '../server';
import { changed, commitOf, fakeRepository, gitAnswers, HISTORY, type FakeRepository } from './fake-git';

function start(folders: Record<string, FakeRepository>, files: Record<string, string> = {}) {
    return createTestServer<typeof server>({
        project: { id: 'shop', name: 'Shop', folder: '/work/shop' },
        files,
        answers: gitAnswers(folders)
    });
}

function release(overrides: object = {}) {
    return { repository: '.', path: 'CHANGELOG.md', version: '1.3.0', date: '2026-12-23', notes: '- One', ...overrides };
}

describe('a survey', () => {
    test('reads the commits since the last version tag', async () => {
        const machine = await start({ '.': fakeRepository({ commits: HISTORY }) });

        expect(await machine.call('survey', '.', {})).toMatchObject({
            ok: true,
            value: { since: 'v1.2.0', versions: ['v1.2.0'], commits: HISTORY.slice(0, 3).map(({ hash }) => ({ hash })) }
        });
    });

    test('reads the whole history without a version, and keeps doing so for a draft that began there', async () => {
        const repository = fakeRepository({ commits: [commitOf('a', 'feat: a', ['release/0.1.0']), commitOf('b', 'feat: b')] });
        const machine = await start({ '.': repository });

        expect(await machine.call('survey', '.', { '.': null })).toMatchObject({ value: { since: null, commits: [{}, {}] } });
        expect(await machine.call('survey', '.', {})).toMatchObject({ value: { since: 'release/0.1.0', commits: [] } });
    });

    test('says when the project is one folder of the repository', async () => {
        const machine = await start({ '.': fakeRepository({ root: '..', commits: HISTORY }) });

        expect(await machine.call('survey', '.', {})).toMatchObject({ value: { repository: { changelog: 'CHANGELOG.md', startsAbove: true } } });
    });

    test('reads the repository that was picked, and the first one otherwise', async () => {
        const machine = await start({ api: fakeRepository({ commits: HISTORY }), web: fakeRepository() });

        expect(await machine.call('survey', '.', {})).toMatchObject({
            value: { repository: { name: 'api', changelog: 'api/CHANGELOG.md', startsAbove: false }, repositories: [{ folder: 'api' }, { folder: 'web' }] }
        });
        expect(await machine.call('survey', 'web', {})).toMatchObject({ value: { repository: { name: 'web' }, commits: [] } });
    });
});

describe('the changelog', () => {
    test('is written and committed alone, whatever else is staged', async () => {
        const repository = fakeRepository({ commits: HISTORY, files: [changed('a.ts')] });
        const machine = await start({ '.': repository }, { 'CHANGELOG.md': '# Changelog\n\n## 1.2.0\n\n- Old\n' });

        expect(await machine.call('commitChangelog', release())).toMatchObject({ value: { branch: 'main', upstream: 'origin/main' } });
        expect(machine.files['CHANGELOG.md']).toBe('# Changelog\n\n## 1.3.0 (2026-12-23)\n\n- One\n\n## 1.2.0\n\n- Old\n');
        expect(machine.asked.find((call) => call.method === 'git.commit')?.args[1]).toMatchObject({ paths: ['CHANGELOG.md'] });
        expect(repository.messages).toEqual(['docs(changelog): release 1.3.0']);
        expect(repository.files).toEqual([changed('a.ts')]);
    });

    test.each([
        ['changes of a person', 'conflict', { files: [changed('CHANGELOG.md', 'unstaged')] }],
        ['no branch', 'refused', { branch: null }]
    ])('stays as it was on %s', async (_, code, options) => {
        const repository = fakeRepository(options);
        const machine = await start({ '.': repository }, { 'CHANGELOG.md': 'Mine' });

        expect(await machine.call('commitChangelog', release())).toMatchObject({ ok: false, error: { code } });
        expect(machine.files['CHANGELOG.md']).toBe('Mine');
        expect(repository.messages).toEqual([]);
    });

    test('a hook that refuses is told, and the next try goes on from the file it left', async () => {
        const repository = fakeRepository({ hook: 'Lint failed' });
        const machine = await start({ '.': repository });

        expect(await machine.call('commitChangelog', release())).toMatchObject({
            error: { code: 'refused', message: 'The commit was refused, so the changelog is written but not committed. Lint failed' }
        });

        repository.hook = null;
        repository.files = [changed('CHANGELOG.md', 'unstaged')];

        expect(await machine.call('commitChangelog', release({ notes: '- Two' }))).toMatchObject({ ok: true });
        expect(machine.files['CHANGELOG.md']).toBe('# Changelog\n\n## 1.3.0 (2026-12-23)\n\n- Two\n');
        expect(machine.storage).toEqual({});
    });
});

test('a branch that is there is told apart', async () => {
    const machine = await start({ '.': fakeRepository({ branches: ['release/1.3.0'] }) });

    expect(await machine.call('makeBranch', { repository: '.', name: 'release/1.3.0', from: 'abc' })).toMatchObject({
        error: { code: 'exists', message: 'A branch for this version is already there. Rename or remove it, then try again.' }
    });
});

test('an agent reads the checklist along a line', async () => {
    const machine = await start({});

    const context = await machine.nodeContext('checklist', {
        release: 'r1',
        version: '1.3.0',
        done: ['notes'],
        extra: [{ id: 'x', label: 'Tell support', done: false }]
    });

    expect(context[0]?.text).toContain('Checklist of release 1.3.0.\n- [x] Read the release notes\n- [ ] Write and commit the changelog');
    expect(context[0]?.text).toEndWith('- [ ] Tell support');
});
