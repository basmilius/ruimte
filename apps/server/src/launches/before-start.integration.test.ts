import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdir, realpath, rm, symlink } from 'node:fs/promises';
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

async function boot(projectFolder: string): Promise<void> {
    folder = projectFolder;

    const home = join(root, 'home');
    store = new ProjectStore(home, projectLinks(), projectOverlays(home));

    const opened = await store.openProject({ folder });
    projectId = opened.summary.projectId;
    await store.save(projectId, opened.document.rev, leadProject());
    worktrees = new Worktrees(home, NO_WORKTREE_AGENTS);
    daemon = await bootTestDaemon({ home, store, clock: new ManualClock(), worktrees });
}

async function chooseInstall(): Promise<void> {
    const launch = { id: 'install', name: 'Install', kind: 'task', command: 'bun install', shared: false };

    expect(await daemon.request('launches.save', { projectId, baseRev: 0, launches: [launch] })).toMatchObject({ ok: true });
    expect(await daemon.request('launch.beforeStart', { projectId, launchId: launch.id })).toMatchObject({ ok: true });
}

beforeEach(async () => {
    root = await template.copy();
});

afterEach(async () => {
    await daemon.stop();
    store.closeAll();
    await rm(root, { recursive: true, force: true });
});

test('a chat in a new worktree runs its first turn once the chosen task failed, and hears how it ended', async () => {
    await boot(join(root, 'repo'));
    await chooseInstall();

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

test('the chosen task runs in the worktree of a project that was opened through a symlink', async () => {
    const link = join(root, 'link');
    await symlink(join(root, 'repo'), link, 'junction');
    await boot(link);
    await chooseInstall();

    const { worktree } = await worktrees.add(folder, 'lexer', { madeBy: 'client', projectId });
    await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: worktree.path });
    await daemon.chats.send(CHAT, 'Run the tests');
    await daemon.until(() => daemon.adapter.spawned.length === 1);

    expect(daemon.adapter.spawned[0]!.options.cwd).toBe(worktree.path);
});

test('a subfolder of a repository opened through a symlink gets the same subfolder of the worktree', async () => {
    const repo = join(await realpath(root), 'a', 'b', 'c', 'repo');
    await mkdir(join(repo, 'packages', 'app'), { recursive: true });
    await initRepo(repo, { 'packages/app/base.txt': 'base\n' });
    await symlink(join(repo, 'packages', 'app'), join(root, 'app'), 'junction');
    await boot(join(root, 'app'));
    await chooseInstall();

    const { worktree } = await worktrees.add(folder, 'lexer', { madeBy: 'client', projectId });
    await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: worktree.path });
    await daemon.until(() => daemon.adapter.spawned.length === 1);

    expect(daemon.adapter.spawned[0]!.options.cwd).toBe(join(worktree.path, 'packages', 'app'));
});

test('closing the project leaves a message that waited in the thread', async () => {
    await boot(join(root, 'repo'));
    await chooseInstall();

    const { worktree } = await worktrees.add(folder, 'lexer', { madeBy: 'client', projectId });
    await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: worktree.path });
    await daemon.chats.send(CHAT, 'Run the tests');
    await daemon.until(() => daemon.adapter.spawned.length === 1);
    await daemon.bundles.projects.endSession('chat', CHAT, true);

    const items = daemon.chats.get(CHAT)!.thread.list();

    expect(turnsOf(items)).toEqual([]);
    expect(items).toContainEqual(expect.objectContaining({ kind: 'note', text: 'The project was closed before this message was sent:\n\nRun the tests' }));
});
