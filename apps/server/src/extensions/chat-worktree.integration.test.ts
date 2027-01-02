import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { type ProjectContent } from '@ruimte/contracts';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import { gitIn, initRepo, testWorktrees } from '../git/test-repo.ts';
import type { Worktrees } from '../git/worktrees.ts';
import { markDrawnChat } from '../projects/drawn-chat.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, stopAll, type TestDaemon } from '../testing/test-daemon.ts';
import { extensionChatStarter } from './extension-chat.ts';

/* A chat an extension starts in a worktree, over a real repository, with fake CLIs behind the daemon. */

const ID = 'acme.starter';
const CONTENT = {
    name: 'Shop',
    color: '#123456',
    views: [{ kind: 'canvas', id: 'main', name: 'Canvas', nodes: [], texts: [], edges: [], layouts: [] }]
} as ProjectContent;

let root: string;
let folder: string;
let store: ProjectStore;
let projectId: string;
let worktrees: Worktrees;
let daemon: TestDaemon;

beforeEach(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'ruimte-chat-worktree-')));
    folder = join(root, 'repo');

    const home = join(root, 'home');

    await initRepo(folder, { 'notes.md': 'Hello' });
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));

    const opened = await store.openProject({ folder });

    projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, CONTENT);
    store.release(projectId);
    worktrees = testWorktrees(home);
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), worktrees });
    daemon.worker.stop();
});

afterEach(() => stopAll([daemon], store, root));

function starterOn(host: AgentHost): ReturnType<typeof extensionChatStarter> {
    return extensionChatStarter({
        host,
        actions: serverActions,
        folderOf: (id) => store.index.folderOf(id),
        projectOfFolder: (place) => store.index.projectOfFolder(place),
        pickedMode: () => undefined,
        markDrawn: (id, viewId, extensionId) => markDrawnChat(store, id, viewId, extensionId)
    });
}

/* The branches that have a worktree, the main checkout left aside. */
async function branchesOut(): Promise<(string | null)[]> {
    return (await worktrees.checkouts(folder)).filter(({ path }) => path !== folder).map(({ branch }) => branch);
}

async function chats(): Promise<{ id: string; cwd?: string | undefined }[]> {
    const canvas = (await store.read(projectId)).views.find((view) => view.id === 'main');

    return canvas?.kind === 'canvas' ? canvas.nodes.filter((node) => node.kind === 'chat') : [];
}

describe('an extension starts a chat in a worktree', () => {
    test('on a new branch from the commit it names', async () => {
        const first = (await gitIn(folder, ['rev-parse', 'HEAD'])).trim();

        await gitIn(folder, ['commit', '--quiet', '--allow-empty', '--message', 'Second']);

        const start = starterOn(daemon.host);
        const { worktree } = await start(ID, { projectId, viewId: 'main', prompt: 'Hi', worktree: { branch: 'fix/it', base: first } }, () => undefined);

        expect(worktree).toMatchObject({ branch: 'fix/it', repository: '.', created: true });
        expect((await gitIn(worktree!.absolutePath, ['rev-parse', 'HEAD'])).trim()).toBe(first);
        expect(await branchesOut()).toEqual(['fix/it']);
    });

    test('that a worktree was made for before, which it uses as it is', async () => {
        const { worktree: made } = await daemon.host.checkouts.add(folder, { branch: 'topic' }, projectId);
        const { nodeId, worktree } = await starterOn(daemon.host)(
            ID,
            { projectId, viewId: 'main', prompt: 'Hi', worktree: { branch: 'topic' } },
            () => undefined
        );

        expect(worktree).toEqual({ branch: 'topic', repository: '.', absolutePath: made.path, created: false });
        expect(daemon.outbox.owed('start-agent', nodeId)).toMatchObject({ payload: { cwd: made.path } });
        expect(await branchesOut()).toEqual(['topic']);
    });

    test('once for a new branch two starts name at the same time', async () => {
        const start = starterOn(daemon.host);
        const options = { projectId, viewId: 'main', prompt: 'Hi', worktree: { branch: 'topic' } };
        const both = await Promise.all([start(ID, options, () => undefined), start(ID, options, () => undefined)]);

        expect(both.map(({ worktree }) => worktree?.created)).toEqual([true, false]);
        expect(both[0].worktree?.absolutePath).toBe(both[1].worktree!.absolutePath);
        expect(await chats()).toHaveLength(2);
    });

    test('and leaves no new worktree, and the one that was there, when it fails', async () => {
        await daemon.host.checkouts.add(folder, { branch: 'topic' }, projectId);

        const start = starterOn(daemon.host);
        const options = { projectId, viewId: 'main', prompt: 'Hi' };

        await expect(start(ID, { ...options, model: 'none', worktree: { branch: 'new' } }, () => undefined)).rejects.toMatchObject({ code: 'not-found' });
        await expect(start(ID, { ...options, model: 'none', worktree: { branch: 'topic' } }, () => undefined)).rejects.toMatchObject({ code: 'not-found' });

        const failing: AgentHost = {
            ...daemon.host,
            projects: new Proxy(daemon.host.projects, {
                get: (target, property, receiver) =>
                    property === 'mutate' ? () => Promise.reject(new Error('ENOSPC')) : Reflect.get(target, property, receiver)
            })
        };

        await expect(starterOn(failing)(ID, { ...options, worktree: { branch: 'new' } }, () => undefined)).rejects.toThrow('ENOSPC');
        expect(await branchesOut()).toEqual(['topic']);
        expect(await chats()).toEqual([]);
    });

    test('but not in one that was made outside Ruimte', async () => {
        await gitIn(folder, ['worktree', 'add', '--quiet', '-b', 'mine', join(root, 'mine')]);

        await expect(
            starterOn(daemon.host)(ID, { projectId, viewId: 'main', prompt: 'Hi', worktree: { branch: 'mine' } }, () => undefined)
        ).rejects.toMatchObject({ code: 'refused' });
        expect(await chats()).toEqual([]);
    });
});
