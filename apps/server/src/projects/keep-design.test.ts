import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fakeClaude, ManualClock, type FakeCli } from '@adecore/agents/testing';
import type { ProjectView } from '@ruimte/contracts';
import { bootTestDaemon, invokeTool, type TestDaemon } from '../testing/test-daemon.ts';
import { keepAgentDesign } from './keep-design.ts';
import { projectOverlays } from './overlays.ts';
import { projectLinks } from './project-file-test-helpers.ts';
import { ProjectStore } from './project-store.ts';

const LEAD: ProjectView = { kind: 'chat', id: 'chat-lead', name: 'Lead', node: { provider: 'claude' } };
const FOLDER = '.ruimte/private/designs/sign-in-pages';

let root: string;
let folder: string;
let projectId: string;
let store: ProjectStore;
let daemon: TestDaemon;
let slowPromptRead: ReturnType<typeof Promise.withResolvers<void>>;

/* The fake, which also says when it read the prompt that keeps its turn open. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            program.onLine(line);

            if (line.includes('slow')) {
                slowPromptRead.resolve();
            }
        }
    };
};

beforeEach(async () => {
    slowPromptRead = Promise.withResolvers<void>();
    root = await mkdtemp(join(tmpdir(), 'ruimte-keep-design-'));
    folder = join(root, 'repo');
    await mkdir(folder);
    store = new ProjectStore(join(root, 'home'), projectLinks(), projectOverlays(join(root, 'home')));
    const opened = await store.openProject({ folder });
    projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, { name: 'repo', color: '#123456', views: [LEAD] });
    daemon = await bootTestDaemon({ home: join(root, 'home'), store, clock: new ManualClock(), installed: ['claude', 'codex'], claudeCli });
    await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder, runtimeMode: 'supervised' });
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

/* A design agent the lead starts, with one page written; `slow` keeps it at work. */
async function designer(prompt: string, cli: 'claude' | 'codex' = 'codex'): Promise<{ id: string; taskId: string }> {
    const lines = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli, task: 'Sign in pages', prompt, design: true });
    const fields = lines[0]!.split('\t');

    await mkdir(join(folder, FOLDER), { recursive: true });
    await writeFile(join(folder, FOLDER, 'Sign in.html'), '<p>sign in</p>');

    return { id: fields[0]!, taskId: fields[5]! };
}

async function viewsOf(): Promise<ProjectView[]> {
    return (await store.read(projectId)).views;
}

describe('keeping the design of a hidden design agent', () => {
    test('makes a design view on the same folder with the chat of the agent as its first, still held to the bounds of its opener', async () => {
        const { id, taskId } = await designer('three pages');
        await daemon.until(() => daemon.tasks.get(taskId)?.status === 'done');
        await daemon.worker.settled();
        const thread = daemon.chats.get(id)!.thread.list().length;

        expect(await keepAgentDesign(store, projectId, id, 'Sign in pages')).toBe(id);

        expect((await viewsOf()).at(-1)).toMatchObject({
            kind: 'design',
            id,
            name: 'Sign in pages',
            titleSource: 'user',
            path: 'sign-in-pages',
            node: { provider: 'codex', providerFixed: true }
        });
        expect(store.hiddenAgents.get(id)).toBeUndefined();
        expect(store.index.locate(id)).toMatchObject({ projectId, standing: 'view' });
        expect(store.index.designOf(id)?.folder).toBe(join(folder, FOLDER));
        expect(daemon.chats.get(id)!.thread.list()).toHaveLength(thread);
        expect(daemon.lineage.startedBy(id)).toBe('chat-lead');
        expect(daemon.lineage.depthOf(id)).toBe(1);
        expect(daemon.lineage.ceilingOf(id)).toBe('supervised');
    });

    test('a second time answers the design there is, and a new design agent gets another folder', async () => {
        const { id } = await designer('three pages');
        await keepAgentDesign(store, projectId, id, 'Sign in pages');
        const before = await viewsOf();

        expect(await keepAgentDesign(store, projectId, id, 'Sign in pages')).toBe(id);
        expect(await viewsOf()).toEqual(before);

        const again = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'codex', task: 'Sign in pages', prompt: 'more', design: true });
        expect(again.some((line) => line.startsWith(`design\t${FOLDER}-2\t`))).toBe(true);
    });

    test('while the agent works leaves its turn running and its task settling, and its opener gives it more work', async () => {
        const { id, taskId } = await designer('slow', 'claude');
        await slowPromptRead.promise;

        await keepAgentDesign(store, projectId, id, 'Sign in pages');
        await daemon.worker.settled();

        expect(daemon.chats.get(id)?.info.activeTurnId).not.toBeNull();
        expect(daemon.tasks.get(taskId)?.status).toBe('open');

        await invokeTool(daemon, 'chat-lead', 'notify', { id, text: 'carry on' });
        await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
        await daemon.worker.settled();
        expect(daemon.tasks.get(taskId)?.status).toBe('done');

        const lines = await invokeTool(daemon, 'chat-lead', 'task_new', { id, prompt: 'a page for errors' });
        const followUp = lines[0]!.split('\t')[1]!;
        await daemon.until(() => daemon.tasks.get(followUp)?.wake === 'sent');
        await daemon.worker.settled();
        expect(daemon.tasks.get(followUp)?.result?.text).toContain('a page for errors');
    });

    test('survives its opener: the chat ends with it, the design and its pages stay', async () => {
        const { id } = await designer('slow', 'claude');
        await slowPromptRead.promise;
        await keepAgentDesign(store, projectId, id, 'Sign in pages');

        expect(daemon.chats.get(id)?.info.activeTurnId).not.toBeNull();

        await store.mutate(projectId, (content) => ({
            content: { ...content, views: content.views.filter((view) => view.id !== 'chat-lead') },
            result: undefined
        }));
        await daemon.until(() => daemon.enqueued.some((work) => work.kind === 'end-children'));
        await daemon.worker.settled();

        expect(daemon.chats.get(id)?.info.activeTurnId).toBeNull();
        expect((await viewsOf()).map((view) => view.id)).toEqual([id]);
        expect((await stat(join(folder, FOLDER, 'Sign in.html'))).isFile()).toBe(true);
    });

    test('knows the folder of the agent before and after, so sharing it later tells its chat where the pages went', async () => {
        const { id } = await designer('three pages');

        expect(store.index.designOf(id)).toBeNull();
        expect(store.index.designFolderOfChat(id)).toBe(join(folder, FOLDER));

        await keepAgentDesign(store, projectId, id, 'Sign in pages');
        await store.save(projectId, await store.revision(projectId), { name: 'repo', color: '#123456', views: await viewsOf() }, [id]);

        expect(store.index.designFolderOfChat(id)).toBe(join(folder, '.ruimte', 'designs', 'sign-in-pages'));
        expect((await stat(join(folder, '.ruimte', 'designs', 'sign-in-pages', 'Sign in.html'))).isFile()).toBe(true);
    });

    test('is refused for an agent that makes no design', async () => {
        const lines = await invokeTool(daemon, 'chat-lead', 'agent_start', { cli: 'codex', task: 'Count', prompt: 'slow' });

        await expect(keepAgentDesign(store, projectId, lines[0]!.split('\t')[0]!, 'Count')).rejects.toMatchObject({ code: 'no-design-agent' });
        expect((await viewsOf()).map((view) => view.id)).toEqual(['chat-lead']);
    });
});
