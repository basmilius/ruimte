import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { turnsOf } from '../chat/chat-test-helpers.ts';
import { leadProject } from '../chat/lead-chat-test-helpers.ts';
import { initRepo, repoTemplate, type RepoTemplate, NO_WORKTREE_AGENTS } from '../git/test-repo.ts';
import { Worktrees } from '../git/worktrees.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, type TestDaemon } from '../testing/test-daemon.ts';

const CHAT = 'chat-lead';

let template: RepoTemplate;
let root: string;
let folder: string;
let projectId: string;
let store: ProjectStore;
let worktrees: Worktrees;
let daemon: TestDaemon;

beforeAll(async () => {
    template = await repoTemplate('ruimte-before-start', (dir) => initRepo(join(dir, 'repo'), { 'base.txt': 'base\n' }));
});

afterAll(async () => {
    await template.dispose();
});

beforeEach(async () => {
    root = await template.copy();
    folder = join(root, 'repo');

    const home = join(root, 'home');
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));

    const opened = await store.openProject({ folder });
    projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, leadProject());
    worktrees = new Worktrees(home, NO_WORKTREE_AGENTS);
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), worktrees });
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

test('a chat in a new worktree runs its first turn once the chosen task failed, and hears how it ended', async () => {
    const launch = { id: 'install', name: 'Install', kind: 'task', command: 'bun install', shared: false };

    expect(await daemon.request('launches.save', { projectId, baseRev: 0, launches: [launch] })).toMatchObject({ ok: true });
    expect(await daemon.request('launch.beforeStart', { projectId, launchId: launch.id })).toMatchObject({ ok: true });

    const { worktree } = await worktrees.add(folder, 'lexer', { madeBy: 'client', projectId });
    await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: worktree.path });
    await daemon.chats.send(CHAT, 'Run the tests');
    await daemon.until(() => daemon.adapter.spawned.length === 1);

    const [install] = daemon.adapter.spawned;

    expect(install!.options.cwd).toBe(worktree.path);
    expect(turnsOf(daemon.chats.get(CHAT)!.thread.list())).toEqual([]);

    install!.exit(1);
    await daemon.until(() => turnsOf(daemon.chats.get(CHAT)!.thread.list()).length === 1 && daemon.chats.get(CHAT)!.info.activeTurnId === null);

    const notes = daemon.chats
        .get(CHAT)!
        .thread.list()
        .flatMap((item) => (item.kind === 'note' ? [item.text] : []));

    expect(notes).toContainEqual(expect.stringContaining('Install ended with exit code 1.'));
    expect(daemon.outbox.owes('run-before-start', CHAT)).toBe(false);
});
