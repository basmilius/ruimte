import { describe, expect, test } from 'bun:test';
import { createTestServer } from '@ruimte/extension/testing';
import type server from '../server';
import { changed, commitOf, gitAnswers, HISTORY, repositoryAt, type FakeRepository } from './fake-git';

const ROOT = '/work/shop';
const place = { id: 'shop', folder: ROOT };

function start(folders: Record<string, FakeRepository>, files: Record<string, string> = {}, folder = ROOT) {
    return createTestServer<typeof server>({
        project: { id: 'shop', name: 'Shop', folder },
        files,
        answers: gitAnswers(folders)
    });
}

function release(overrides: object = {}) {
    return { folder: '.', version: '1.3.0', date: '2026-12-23', notes: '- One', written: null, ...overrides };
}

describe('a survey', () => {
    test('reads the commits since the last version tag', async () => {
        const machine = await start({ '.': repositoryAt(ROOT, { commits: HISTORY }) });

        expect(await machine.call('survey', place, '.', {})).toMatchObject({
            ok: true,
            value: { done: true, value: { since: 'v1.2.0', versions: ['v1.2.0'], commits: HISTORY.slice(0, 3).map(({ hash }) => ({ hash })) } }
        });
    });

    test('reads the whole history without a version, and keeps doing so for a draft that began there', async () => {
        const repository = repositoryAt(ROOT, { commits: [commitOf('a', 'feat: a', ['release/0.1.0']), commitOf('b', 'feat: b')] });
        const machine = await start({ '.': repository });

        expect(await machine.call('survey', place, '.', { '.': null })).toMatchObject({ value: { value: { since: null, commits: [{}, {}] } } });
        expect(await machine.call('survey', place, '.', {})).toMatchObject({ value: { value: { since: 'release/0.1.0', commits: [] } } });
    });

    test('finds a repository that starts above the project folder', async () => {
        const machine = await start({ '.': repositoryAt('/work', { commits: HISTORY }), src: repositoryAt('/work') }, { 'src/a.ts': '' });

        expect(await machine.call('survey', place, '.', {})).toMatchObject({
            value: { value: { repositories: [{ folder: '.', changelog: 'CHANGELOG.md', changelogInRepository: 'shop/CHANGELOG.md' }] } }
        });
    });

    test('finds two repositories in a folder that is none itself', async () => {
        const machine = await start(
            { api: repositoryAt(`${ROOT}/api`, { commits: HISTORY }), web: repositoryAt(`${ROOT}/web`) },
            { 'api/a.ts': '', 'web/b.ts': '', 'docs/c.md': '' }
        );

        expect(await machine.call('survey', place, '.', {})).toMatchObject({
            value: { value: { repository: { name: 'api' }, repositories: [{ folder: 'api', changelogInRepository: 'CHANGELOG.md' }, { folder: 'web' }] } }
        });
        expect(await machine.call('survey', place, 'web', {})).toMatchObject({ value: { value: { repository: { name: 'web' }, commits: [] } } });
    });
});

describe('the changelog', () => {
    test('is written, staged by its path in the repository and committed alone', async () => {
        const repository = repositoryAt('/work', { commits: HISTORY, files: [changed('shop/a.ts', 'unstaged')] });
        const machine = await start({ '.': repository }, { 'CHANGELOG.md': '# Changelog\n\n## 1.2.0\n\n- Old\n' });
        const answer = await machine.call('commitChangelog', place, release());

        expect(answer).toMatchObject({ value: { done: true, value: { branch: 'main', path: 'CHANGELOG.md' } } });
        expect(machine.files['CHANGELOG.md']).toBe('# Changelog\n\n## 1.3.0 (2026-12-23)\n\n- One\n\n## 1.2.0\n\n- Old\n');
        expect(machine.asked.find((call) => call.method === 'git.stage')?.args[0]).toEqual(['shop/CHANGELOG.md']);
        expect(repository.messages).toEqual(['docs(changelog): release 1.3.0']);
        expect(repository.files).toEqual([changed('shop/a.ts', 'unstaged')]);
    });

    test('goes into the folder of the repository it is about', async () => {
        const machine = await start({ api: repositoryAt(`${ROOT}/api`, { commits: HISTORY }) }, { 'api/a.ts': '' });

        await machine.call('commitChangelog', place, release({ folder: 'api' }));

        expect(Object.keys(machine.files)).toContain('api/CHANGELOG.md');
        expect(machine.asked.find((call) => call.method === 'git.stage')?.args[0]).toEqual(['CHANGELOG.md']);
    });

    test.each([
        ['others-staged', { files: [changed('a.ts')] }],
        ['changelog-changed', { files: [changed('CHANGELOG.md', 'unstaged')] }],
        ['detached', { branch: null }],
        ['changelog-outside', { root: '/elsewhere' }]
    ])('stays as it was on %s', async (reason, options) => {
        const repository = repositoryAt(ROOT, options);
        const machine = await start({ '.': repository }, { 'CHANGELOG.md': 'Mine' });

        expect(await machine.call('commitChangelog', place, release())).toMatchObject({ ok: true, value: { done: false, reason } });
        expect(machine.files['CHANGELOG.md']).toBe('Mine');
        expect(repository.messages).toEqual([]);
    });

    test('a hook that refuses is told, and the next try goes on from the file it left', async () => {
        const repository = repositoryAt(ROOT, { hook: 'Lint failed' });
        const machine = await start({ '.': repository });
        const first = await machine.call('commitChangelog', place, release());

        expect(first).toMatchObject({ value: { done: false, reason: 'hook', detail: 'Lint failed', written: expect.any(String) } });

        repository.hook = null;
        const written = first.ok && !first.value.done ? (first.value.written ?? null) : null;

        expect(await machine.call('commitChangelog', place, release({ notes: '- Two', written }))).toMatchObject({ value: { done: true } });
        expect(machine.files['CHANGELOG.md']).toBe('# Changelog\n\n## 1.3.0 (2026-12-23)\n\n- Two\n');
    });
});

test('a branch that is there is told apart', async () => {
    const machine = await start({ '.': repositoryAt(ROOT, { branches: ['release/1.3.0'] }) });

    expect(await machine.call('makeBranch', place, { folder: '.', name: 'release/1.3.0', from: 'abc' })).toMatchObject({
        value: { done: false, reason: 'branch-exists' }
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
