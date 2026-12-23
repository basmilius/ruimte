import { describe, expect, test } from 'bun:test';
import type { Json } from '@ruimte/extension/client';
import { createTestHost, createTestServer, type TestHostAnswers, type TestScreen } from '@ruimte/extension/testing';
import type server from '../server';
import { changed, gitAnswers, HISTORY, repositoryAt, type FakeRepository } from './fake-git';

const project = { id: 'shop', name: 'Shop', folder: '/work/shop' };

async function open(repository: FakeRepository, answers: TestHostAnswers = {}, language = 'en') {
    const machine = await createTestServer<typeof server>({
        project,
        answers: { ...gitAnswers({ '.': repository }), 'artifacts.publish': () => published }
    });
    const host = await createTestHost({ project, language, answers: { ...answers, server: machine } });
    const panel = await host.render(host.panel('release'));

    return { machine, host, panel };
}

const published = {
    artifact: { id: 'a', title: 'Release notes', kind: 'report', key: null, createdAt: 0 },
    version: { id: 'v', number: 1 },
    existing: false
};

function shop(options: Partial<FakeRepository> = {}): FakeRepository {
    return repositoryAt(project.folder, { commits: HISTORY, ...options });
}

function field(panel: TestScreen, tag: 'input' | 'textarea'): HTMLInputElement {
    const found = panel.container.querySelector<HTMLInputElement>(`${tag}:not([aria-hidden])`);

    if (found === null) {
        throw new Error(`No ${tag} on screen`);
    }

    return found;
}

describe('the panel', () => {
    test('takes a release from its commits to the commands that push it', async () => {
        const repository = shop();
        const { machine, host, panel } = await open(repository);
        await panel.until(() => panel.text().includes('3 commits'));

        expect(field(panel, 'input').value).toBe('1.3.0');
        expect(panel.text()).toContain('Left out of the notes');

        await panel.click('Draft notes');
        await panel.type(field(panel, 'textarea'), '### Features\n\n- Find in files');
        await panel.click('Commit');
        await panel.until(() => panel.text().includes('Push it yourself'));

        expect(host.dialogs[0]).toMatchObject({ title: 'Commit the changelog of 1.3.0?' });
        expect(machine.files['CHANGELOG.md']).toContain('- Find in files');

        await panel.click('Make branch');
        await panel.until(() => panel.text().includes('git push origin main release/1.3.0 v1.3.0'));
        await panel.click('Publish');
        await panel.until(() => panel.text().includes('Version 1'));

        expect(repository.branches).toContain('release/1.3.0');
        expect(machine.asked.find((call) => call.method === 'artifacts.publish')?.args).toMatchObject([
            [{ name: 'release-notes-1.3.0.md', text: '# Release notes 1.3.0\n\n### Features\n\n- Find in files\n' }],
            { kind: 'report' }
        ]);
    });

    test('keeps a commit that lands after the person closed the panel', async () => {
        const repository = shop();
        const machine = await createTestServer<typeof server>({ project, answers: gitAnswers({ '.': repository }) });
        const gate = Promise.withResolvers<void>();
        const host = await createTestHost({
            project,
            answers: {
                server: {
                    survey: async (...args: Parameters<typeof server.survey>) => {
                        const answer = await machine.call('survey', ...args);

                        return answer.ok ? answer.value : null;
                    },
                    commitChangelog: async () => {
                        await gate.promise;

                        return { done: true, value: { hash: 'abc1234', branch: 'main', path: 'CHANGELOG.md' } };
                    },
                    follow: () => ({ done: true, value: { diagram: false } })
                }
            }
        });
        const panel = await host.render(host.panel('release'));
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Commit');
        panel.unmount();
        gate.resolve();

        const again = await host.render(host.panel('release'));
        await again.until(() => again.text().includes('Push it yourself'));
    });

    test('commits nothing when the person says no', async () => {
        const repository = shop();
        const { panel } = await open(repository, { confirm: false });
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Commit');

        expect(repository.messages).toEqual([]);
        expect(panel.text()).not.toContain('Push it yourself');
    });

    test('says under the step why a commit did not happen', async () => {
        const { panel } = await open(shop({ files: [changed('src/a.ts')] }));
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Commit');
        await panel.until(() => panel.text().includes('Commit or unstage them first: src/a.ts'));
    });

    test('puts what the agent wrote in the notes, and takes it back', async () => {
        const { panel } = await open(shop(), { 'agents.run': () => ({ text: '```markdown\n### Features\n\n- Search\n```' }) });
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        const drafted = field(panel, 'textarea').value;

        await panel.click('Polish with an agent');
        await panel.until(() => field(panel, 'textarea').value === '### Features\n\n- Search');
        await panel.click('Undo the polish');

        expect(field(panel, 'textarea').value).toBe(drafted);
    });

    test('stops the agent and keeps the notes', async () => {
        const { panel } = await open(shop(), {
            'agents.run': (_prompt, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped'))))
        });
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Polish with an agent');
        await panel.click('Stop');
        await panel.until(() => panel.find('Polish with an agent'));

        expect(field(panel, 'textarea').value).toContain('Find in files');
        expect(panel.text()).not.toContain('Stopped');
    });

    test('tells of commits that came in after the draft', async () => {
        const repository = shop();
        const { host, panel } = await open(repository);
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');

        repository.commits = [{ ...HISTORY[0]!, hash: 'new', shortHash: 'new', subject: 'fix: one more' }, ...repository.commits];
        host.fire('git.changed', { paths: null });
        await panel.until(() => panel.text().includes('1 commit came in after this draft.'));
        await panel.click('Draft again');

        expect(field(panel, 'textarea').value).toContain('One more');
    });

    test('has an empty state for no commits and one for no repository', async () => {
        const nothing = await open(shop({ commits: HISTORY.slice(3) }));
        await nothing.panel.until(() => nothing.panel.text().includes('No commits since v1.2.0.'));
        nothing.panel.unmount();

        const machine = await createTestServer<typeof server>({ project, answers: gitAnswers({}) });
        const host = await createTestHost({ project, answers: { server: machine } });
        const panel = await host.render(host.panel('release'));
        await panel.until(() => panel.text().includes('No git repository here.'));
    });

    test('shows what failed, and reads again', async () => {
        const repository = shop();
        const answers = gitAnswers({ '.': repository });
        const machine = await createTestServer<typeof server>({ project, answers });
        const survey = { fails: true };
        const host = await createTestHost({
            project,
            answers: {
                server: {
                    survey: async (...args: Parameters<typeof server.survey>) => {
                        if (survey.fails) {
                            throw new Error('Git is locked');
                        }

                        const answer = await machine.call('survey', ...args);

                        return answer.ok ? answer.value : null;
                    }
                }
            }
        });
        const panel = await host.render(host.panel('release'));
        await panel.until(() => panel.text().includes('Git is locked'));

        survey.fails = false;
        await panel.click('Try again');
        await panel.until(() => panel.find('Draft notes'));
    });

    test('speaks Dutch', async () => {
        const { panel } = await open(shop(), {}, 'nl');
        await panel.until(() => panel.find('Maak een opzet'));
    });
});

describe('what follows the release', () => {
    test('the checklist lands on the canvas with what is done', async () => {
        const { host, panel } = await open(shop());
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Checklist');
        await panel.until(() => host.canvas.created().length === 1);

        expect(host.canvas.revealed()).toEqual([host.canvas.created()[0]!.id]);
        expect(host.calls.find((call) => call.method === 'canvas.createNode')?.args[1]).toMatchObject({ data: { version: '1.3.0', done: [] } });
    });

    test('the diagram shows the release as far as it is', async () => {
        const machine = await createTestServer<typeof server>({
            project: { ...project, views: [{ id: 'canvas' }, { id: 'flow', kind: 'diagram' }] },
            answers: gitAnswers({ '.': shop() })
        });
        const host = await createTestHost({ project, answers: { server: machine, 'views.create': () => ({ id: 'flow' }) } });
        const panel = await host.render(host.panel('release'));
        await panel.until(() => panel.find('Draft notes'));
        await panel.click('Draft notes');
        await panel.click('Diagram');
        const written = () => machine.asked.find((call) => call.method === 'diagrams.write');
        await panel.until(() => written() !== undefined);

        expect(written()?.args[1]).toMatchObject({
            title: 'Release 1.3.0',
            nodes: [{ label: 'v1.2.0' }, { label: '3 commits' }, { label: 'Read the notes', tone: 'accent' }, {}, {}, {}, {}]
        });
        expect(host.calls.find((call) => call.method === 'views.create')?.args).toEqual([{ kind: 'diagram', name: 'Release 1.3.0' }]);
    });

    test('a step ticks the checklist and the diagram of its release alone', async () => {
        const checklist = (release: string) => ({ release, version: '1.2.9', done: ['push'], extra: [] }) satisfies Json;
        const machine = await createTestServer<typeof server>({
            project: { ...project, views: [{ id: 'canvas' }, { id: 'flow', kind: 'diagram' }] },
            nodes: [
                { id: 'mine', type: 'checklist', data: checklist('r1') },
                { id: 'other', type: 'checklist', data: checklist('r2') }
            ]
        });
        const picture = { title: 'Release 1.3.0', nodes: [{ id: 'notes', label: 'Notes' }], edges: [] };

        expect(await machine.call('follow', project, { id: 'r1', version: '1.3.0', done: ['notes'], diagram: { view: 'flow', picture } })).toEqual({
            ok: true,
            value: { done: true, value: { diagram: true } }
        });
        expect(machine.nodes.map((node) => node.data)).toEqual([{ release: 'r1', version: '1.3.0', done: ['push', 'notes'], extra: [] }, checklist('r2')]);
        expect(machine.asked.find((call) => call.method === 'diagrams.write')?.result.ok).toBe(true);
    });

    test('a person ticks a step and adds a check', async () => {
        const data = { release: 'r1', version: '1.3.0', done: [], extra: [] };
        const host = await createTestHost({ project: { nodes: [{ id: 'list', kind: 'extension', extension: { type: 'checklist', data } }] } });
        const node = await host.render(host.node('checklist'), { node: 'list' });

        await node.click(node.container.querySelector('input[type=checkbox]')!);
        await node.type('Add a check', 'Tell support');
        node.container.querySelector('form')!.requestSubmit();
        await node.until(() => node.text().includes('Tell support') && node.text().includes('1 of 6'));
    });
});
