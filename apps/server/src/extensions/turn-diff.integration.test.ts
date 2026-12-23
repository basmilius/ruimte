import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChatCheckpointDiff } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { Checkpoints } from '../git/checkpoints.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, repoTemplate, type RepoTemplate } from '../git/test-repo.ts';
import { Worktrees } from '../git/worktrees.ts';
import type { ProjectCallContext } from './calls/call.ts';
import { chatsCalls } from './calls/chats.ts';
import { extensionChatControl } from './extension-chats.ts';

let template: RepoTemplate;
let root: string;
let checkpoints: Checkpoints;
let worktrees: Worktrees;

beforeAll(async () => {
    template = await repoTemplate('ruimte-extension-turns', async (folder) => {
        const shop = join(folder, 'shop');

        await initRepo(shop, { '.gitignore': 'libs\n' });

        for (const inside of ['app', 'other', join('app', '.ruimte')]) {
            await mkdir(join(shop, inside), { recursive: true });
            await writeFile(join(shop, inside, 'a.txt'), 'One\n');
        }

        await gitIn(shop, ['add', '--all']);
        await gitIn(shop, ['commit', '--quiet', '--message', 'Files']);
        await gitIn(shop, ['worktree', 'add', '--quiet', '-b', 'topic', join(folder, 'topic')]);
        await gitIn(shop, ['worktree', 'add', '--quiet', '-b', 'second', join(folder, 'second')]);
        await initRepo(join(shop, 'app', 'libs'), { 'a.txt': 'One\n' });
    });
});

beforeEach(async () => {
    root = await template.copy();

    // A copy of a template still names its worktrees where the template stood.
    await gitIn(join(root, 'shop'), ['worktree', 'repair', join(root, 'topic'), join(root, 'second')]);

    const machineHome = new MachineHome(join(root, 'home'));

    checkpoints = new Checkpoints(join(root, 'checkpoints'), machineHome);
    worktrees = new Worktrees(join(root, 'home'), NO_WORKTREE_AGENTS);
});

afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 5 });
});

afterAll(() => template.dispose());

/* What a turn in `cwd` that wrote these files looks like to an extension of the project in `folder`. */
async function turnOf(folder: string, cwd: string, written: readonly string[]) {
    const before = await checkpoints.take(cwd);

    for (const file of written) {
        await writeFile(file, 'Two\n');
    }

    const diff = (await checkpoints.diff(cwd, before!)) as ChatCheckpointDiff;
    const chats = extensionChatControl({
        chats: { get: () => ({ info: { cwd }, thread: { get: () => ({ kind: 'turn' }) } }), hasStored: async () => false, turnDiff: async () => diff },
        lineage: { startedBy: () => null },
        checkoutOf: (path: string) => worktrees.checkoutOf(path)
    } as never);
    const context = {
        projectId: 'p1',
        grant: { check: () => undefined },
        machine: { projects: () => ({ projectOfNode: () => 'p1', folderOf: () => folder }), chats: () => chats }
    } as unknown as ProjectCallContext;
    const answer = await chatsCalls['chats.turnDiff'](context, { id: 'chat-1' }, { id: 'turn-1' });

    return answer?.files.map((file) => ({ path: file.path, text: file.diff.includes('Two') })).sort((a, b) => a.path.localeCompare(b.path));
}

const OPEN = { path: 'a.txt', text: true };
const HELD = [
    { path: '../other/a.txt', text: false },
    { path: '.ruimte/a.txt', text: false }
];

test('a turn in a folder of a larger repository names its files from the project folder', async () => {
    const app = join(root, 'shop', 'app');

    expect(await turnOf(app, app, [join(app, 'a.txt')])).toEqual([OPEN]);
});

test('a chat that works above the project keeps back what lies outside it and the state of Ruimte', async () => {
    const shop = join(root, 'shop');
    const written = ['app/a.txt', 'app/.ruimte/a.txt', 'other/a.txt'].map((path) => join(shop, path));

    expect(await turnOf(join(shop, 'app'), shop, written)).toEqual([...HELD, OPEN]);
});

test('a turn in a worktree names its files as the project has them, and holds them to the same', async () => {
    const topic = join(root, 'topic');
    const written = ['app/a.txt', 'app/.ruimte/a.txt', 'other/a.txt'].map((path) => join(topic, path));

    expect(await turnOf(join(root, 'shop', 'app'), topic, written)).toEqual([...HELD, OPEN]);
});

test('a project that stands in a worktree itself names the files of another worktree as its own', async () => {
    const second = join(root, 'second');

    expect(await turnOf(join(root, 'topic'), second, [join(second, 'app', 'a.txt')])).toEqual([{ path: 'app/a.txt', text: true }]);
});

test('a turn in a repository below the project folder names its files with the folder of that repository', async () => {
    const libs = join(root, 'shop', 'app', 'libs');

    expect(await turnOf(join(root, 'shop', 'app'), libs, [join(libs, 'a.txt')])).toEqual([{ path: 'libs/a.txt', text: true }]);
});
