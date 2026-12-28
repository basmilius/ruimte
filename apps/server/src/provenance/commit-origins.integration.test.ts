import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentEvent } from '@adecore/agents/host';
import type { GitActionPayload, ProvenanceCommit, ServerFrame, WorktreeMergePayload } from '@ruimte/contracts';
import { Dispatcher } from '../dispatcher.ts';
import { gitIn, initRepo, NO_WORKTREE_AGENTS, repoSnapshots, testWorktrees, type RepoSnapshots } from '../git/test-repo.ts';
import { WorktreeMerge } from '../git/worktree-merge.ts';
import type { Worktrees } from '../git/worktrees.ts';
import { gitArea } from '../handlers/git.ts';
import { gitDepsWith } from '../handlers/test-helpers.ts';
import type { SessionEvent } from '../wire.ts';
import { CommitOrigins } from './commit-origins.ts';
import { sweepCommitChats } from './commit-register.ts';
import { type ProvenanceChat, ProvenanceService } from './provenance-service.ts';

const DAY = 24 * 60 * 60 * 1000;
const NO_STOP = new AbortController().signal;

let snapshots: RepoSnapshots;
let repo: string;
let home: string;
let worktrees: Worktrees;
let merges: WorktreeMerge;
let provenance: ProvenanceService;
let origins: CommitOrigins;
let dispatcher: Dispatcher;
let titles: Map<string, string>;
let cwds: Map<string, string>;
let heard: SessionEvent[];
let now: number;
let ids = 0;

beforeAll(async () => {
    snapshots = await repoSnapshots('commit-origins');
    await initRepo(join(snapshots.root, 'repo'), { 'score.ts': 'one\ntwo\n', 'other.ts': 'three\n' });
    await snapshots.take('start');
});

afterAll(async () => {
    await snapshots.dispose();
});

beforeEach(async () => {
    await snapshots.restore('start');
    repo = join(snapshots.root, 'repo');
    home = join(snapshots.root, 'home');
    now = 1000;
    heard = [];
    titles = new Map([
        ['chat-a', 'Ranking'],
        ['chat-b', 'Cleanup'],
        ['chat-lexer', 'Lexer']
    ]);
    cwds = new Map();
    worktrees = testWorktrees(home);
    merges = new WorktreeMerge(worktrees, NO_WORKTREE_AGENTS);

    const chat = (chatId: string): ProvenanceChat => ({
        provider: 'claude',
        cwd: cwds.get(chatId) ?? repo,
        checkpointOf: () => undefined,
        headsOf: () => undefined,
        turnNumberOf: () => 3,
        promptOf: () => `Prompt of ${chatId}`
    });

    provenance = new ProvenanceService({
        home,
        locate: () => ({ projectId: 'p1', folder: repo }),
        folderOf: () => repo,
        projectIds: () => ['p1'],
        holders: () => [],
        chat,
        now: () => now
    });
    origins = new CommitOrigins({
        home,
        now: () => now,
        checkoutOf: (folder) => worktrees.checkoutOf(folder).catch(() => null),
        chat,
        writersOf: (root, files) => provenance.writersOf(root, files),
        about: async (chatId) => {
            const title = titles.get(chatId);

            return title === undefined ? null : { title, provider: 'claude', ...(chatId === 'chat-lexer' ? { openedBy: 'Ranking' } : {}) };
        },
        projectOf: () => 'p1',
        holders: () => ['client']
    });
    origins.subscribe('client', (event) => heard.push(event));
    merges.provideNotes(origins);
    dispatcher = new Dispatcher();
    gitArea(gitDepsWith({ worktrees, merges, origins })).handlers?.(dispatcher);
});

function send(chatId: string, item: Record<string, unknown>): void {
    const event = { event: 'chat.event', payload: { chatId, event: { type: 'item', item } } } as AgentEvent;

    provenance.consume(event);
    origins.consume(event);
}

/* A Write as the CLI reports it, once the file is on disk. */
async function write(chatId: string, file: string, text: string, turnId = `turn-${chatId}`): Promise<void> {
    const path = join(cwds.get(chatId) ?? repo, file);
    const id = `tool-${++ids}`;

    await writeFile(path, text);
    send(chatId, {
        id,
        createdAt: 1,
        turnId,
        kind: 'tool',
        toolUseId: id,
        name: 'Write',
        input: { file_path: path, content: text },
        output: null,
        state: 'done',
        parentToolUseId: null
    });
    await provenance.idle();
}

async function settle(chatId: string, before: string, after?: string): Promise<void> {
    send(chatId, {
        id: `turn-${chatId}`,
        createdAt: 1,
        turnId: `turn-${chatId}`,
        kind: 'turn',
        state: 'done',
        endedAt: 2,
        costUsd: 0,
        checkpointHead: before,
        checkpointHeadAfter: after ?? (await head(cwds.get(chatId)))
    });
    await origins.idle();
}

async function head(cwd = repo): Promise<string> {
    return (await gitIn(cwd, ['rev-parse', 'HEAD'])).trim();
}

async function commitFiles(cwd: string, message: string, ...files: string[]): Promise<string> {
    await gitIn(cwd, ['add', '--', ...files]);
    await gitIn(cwd, ['commit', '--quiet', '--message', message, '--', ...files]);

    return await head(cwd);
}

/* A commit the way the git panel makes one. */
async function panelCommit(extra: Partial<GitActionPayload> = {}): Promise<string> {
    await ask('git.action', { cwd: repo, actionId: `commit-${++ids}`, kind: 'commit', subject: 'A commit', ...extra });

    return await head();
}

/* A request that sends its progress ahead of its answer. */
async function ask(type: string, payload: unknown): Promise<void> {
    const frames: ServerFrame[] = [];

    await dispatcher.handle({ id: 'client', send: (frame) => frames.push(frame) }, JSON.stringify({ id: 'request', type, payload }));
    expect(frames.at(-1)).toMatchObject({ id: 'request', ok: true });
}

async function chatsOf(hash: string): Promise<ProvenanceCommit['chats']> {
    return (await origins.read(repo, [hash]))[0]?.chats ?? [];
}

async function merge(path: string, extra: Partial<WorktreeMergePayload> = {}): Promise<void> {
    await merges.merge({ repo, path, actionId: `merge-${++ids}`, strategy: 'merge', ...extra }, () => undefined);
}

/* A worktree made for a chat, with a commit in it that no turn was seen making. */
async function lexer(file = 'lexer.ts', text = 'lexer\n'): Promise<string> {
    const { worktree } = await worktrees.add(repo, 'lexer', { madeBy: 'verb', nodeId: 'chat-lexer' });

    await writeFile(join(worktree.path, file), text);
    await commitFiles(worktree.path, 'Add the lexer', file);

    return worktree.path;
}

describe('a commit of the git panel', () => {
    test('comes from the chats that wrote the staged files, read before the commit ends their provenance', async () => {
        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await write('chat-b', 'other.ts', 'THREE\n');
        await gitIn(repo, ['add', 'score.ts']);

        const hash = await panelCommit();

        expect(await chatsOf(hash)).toEqual([
            { chatId: 'chat-a', title: 'Ranking', provider: 'claude', turnId: 'turn-chat-a', turn: 3, prompt: 'Prompt of chat-a', certain: true }
        ]);
        expect(heard).toEqual([{ event: 'provenance.committed', payload: { projectId: 'p1', hashes: [hash] } }]);
    });

    test('is only possibly from a chat when the staged file was changed again after it was staged', async () => {
        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await gitIn(repo, ['add', 'score.ts']);
        await writeFile(join(repo, 'score.ts'), 'ONE\ntwo\nmine\n');

        expect(await chatsOf(await panelCommit())).toMatchObject([{ chatId: 'chat-a', certain: false }]);
    });

    test('keeps the chat of the commit it amends', async () => {
        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await panelCommit({ stageAll: true });
        await write('chat-b', 'other.ts', 'THREE\n');

        const hash = await panelCommit({ stageAll: true, amend: true });

        expect((await chatsOf(hash)).map((chat) => chat.chatId).sort()).toEqual(['chat-a', 'chat-b']);
    });

    test("of a person's own work names nobody, also not the chat that was in a turn", async () => {
        const before = await head();

        await writeFile(join(repo, 'score.ts'), 'mine\n');

        const hash = await panelCommit({ stageAll: true });

        await settle('chat-b', before);
        expect(await chatsOf(hash)).toEqual([]);
    });
});

describe('the merge of a worktree', () => {
    test('leaves its commits with the chat it was made for, also once the worktree is gone', async () => {
        const path = await lexer();
        const own = await head(path);

        await merge(path, { remove: true });
        expect((await worktrees.list(repo)).some((worktree) => worktree.path === path)).toBe(false);

        const owner = { chatId: 'chat-lexer', title: 'Lexer', provider: 'claude', openedBy: 'Ranking', certain: true } as const;

        expect(await origins.read(repo, [await head(), own])).toEqual([
            { hash: await head(), mergedFrom: 'lexer', chats: [owner] },
            { hash: own, mergedFrom: 'lexer', chats: [owner] }
        ]);
    });

    test.each(['squash', 'rebase'] as const)('is found under the commit a %s made', async (strategy) => {
        const path = await lexer();

        await writeFile(join(repo, 'other.ts'), 'THREE\n');
        await commitFiles(repo, 'Move on', 'other.ts');
        await merge(path, { strategy });

        expect(await chatsOf(await head())).toMatchObject([{ chatId: 'chat-lexer', certain: true }]);
        expect(await chatsOf(await head(path))).toHaveLength(strategy === 'rebase' ? 1 : 0);
    });

    test('keeps the turn a commit was made in, also under the hash a rebase gave it', async () => {
        const { worktree } = await worktrees.add(repo, 'lexer', { madeBy: 'verb', nodeId: 'chat-lexer' });

        cwds.set('chat-lexer', worktree.path);

        const before = await head(worktree.path);

        await write('chat-lexer', 'lexer.ts', 'lexer\n');
        await commitFiles(worktree.path, 'Add the lexer', 'lexer.ts');
        await settle('chat-lexer', before);
        await writeFile(join(repo, 'other.ts'), 'THREE\n');
        await commitFiles(repo, 'Move on', 'other.ts');
        await merge(worktree.path, { strategy: 'rebase' });

        expect(await chatsOf(await head())).toMatchObject([{ chatId: 'chat-lexer', turn: 3, prompt: 'Prompt of chat-lexer', certain: true }]);
    });

    test('that waited on a conflict is noted once a person finished it', async () => {
        const path = await lexer('score.ts', 'lexer\ntwo\n');

        await writeFile(join(repo, 'score.ts'), 'main\ntwo\n');
        await commitFiles(repo, 'Move on', 'score.ts');
        await merge(path);
        await writeFile(join(repo, 'score.ts'), 'both\ntwo\n');
        await gitIn(repo, ['add', 'score.ts']);
        await ask('git.operation', { cwd: repo, action: 'continue', actionId: 'go-on' });

        expect(await chatsOf(await head())).toMatchObject([{ chatId: 'chat-lexer', certain: true }]);
    });
});

describe('a turn in which HEAD moved', () => {
    test('made a commit for certain when it wrote every file in it', async () => {
        const before = await head();

        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await commitFiles(repo, 'Rank', 'score.ts');
        await settle('chat-a', before);

        expect(await chatsOf(await head())).toMatchObject([{ chatId: 'chat-a', turnId: 'turn-chat-a', turn: 3, certain: true }]);
    });

    test('made one for certain in a checkout behind a symlink, also when the file it deleted took its folder along', async () => {
        const linked = join(snapshots.root, 'linked');

        await symlink(repo, linked);

        try {
            await mkdir(join(repo, 'lib'));
            await writeFile(join(repo, 'lib/old.ts'), 'old\n');
            await commitFiles(repo, 'Before', 'lib/old.ts');
            cwds.set('chat-a', linked);

            const before = await head();

            await write('chat-a', 'score.ts', 'ONE\ntwo\n');

            const changed = await commitFiles(repo, 'Rank', 'score.ts');

            await rm(join(repo, 'lib'), { recursive: true });
            send('chat-a', {
                id: 'tool-delete',
                createdAt: 1,
                turnId: 'turn-chat-a',
                kind: 'tool',
                toolUseId: 'tool-delete',
                name: 'fileChange',
                input: {},
                changes: [{ path: join(linked, 'lib/old.ts'), kind: 'delete', diff: '' }],
                output: null,
                state: 'done',
                parentToolUseId: null
            });

            const deleted = await commitFiles(repo, 'Clean up', 'lib/old.ts');

            await settle('chat-a', before);

            expect(await chatsOf(changed)).toMatchObject([{ chatId: 'chat-a', certain: true }]);
            expect(await chatsOf(deleted)).toMatchObject([{ chatId: 'chat-a', certain: true }]);
        } finally {
            await rm(linked, { force: true });
        }
    });

    test('possibly made one that holds a file it did not write, or wrote only afterward', async () => {
        const before = await head();

        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await writeFile(join(repo, 'other.ts'), 'by a shell command\n');

        const mixed = await commitFiles(repo, 'Rank', 'score.ts', 'other.ts');

        await writeFile(join(repo, 'new.ts'), 'new\n');

        const early = await commitFiles(repo, 'Something new', 'new.ts');

        now = Date.now() + DAY;
        await write('chat-a', 'new.ts', 'newer\n');
        await settle('chat-a', before);

        expect(await chatsOf(mixed)).toMatchObject([{ chatId: 'chat-a', certain: false }]);
        expect(await chatsOf(early)).toMatchObject([{ chatId: 'chat-a', certain: false }]);
    });

    test('leaves two candidates until one of them turns out to have written it', async () => {
        const before = await head();

        titles.set('chat-c', 'Third');
        await write('chat-a', 'score.ts', 'ONE\ntwo\n');
        await commitFiles(repo, 'Rank', 'score.ts');
        await settle('chat-b', before);
        await settle('chat-c', before);
        expect((await chatsOf(await head())).map(({ chatId, certain }) => [chatId, certain])).toEqual([
            ['chat-b', false],
            ['chat-c', false]
        ]);

        await settle('chat-a', before);
        expect((await chatsOf(await head())).map(({ chatId, certain }) => [chatId, certain])).toEqual([['chat-a', true]]);
    });

    test('claims nothing a pull or a switch of branch brought in', async () => {
        const before = await head();

        await gitIn(repo, ['switch', '--quiet', '--create', 'side']);
        await writeFile(join(repo, 'other.ts'), 'side\n');

        const side = await commitFiles(repo, 'On the side', 'other.ts');

        await gitIn(repo, ['switch', '--quiet', 'main']);
        // A commit someone else made was never in this reflog, so the traces of making it here have to go.
        await gitIn(repo, ['reflog', 'expire', '--expire=all', '--all']);
        await gitIn(repo, ['merge', '--quiet', '--ff-only', 'side']);
        await settle('chat-a', before);

        expect(await chatsOf(side)).toEqual([]);
    });
});

test('a chat that is gone keeps the title it had', async () => {
    await write('chat-a', 'score.ts', 'ONE\ntwo\n');

    const hash = await panelCommit({ stageAll: true });

    titles.set('chat-a', 'Better ranking');
    expect(await chatsOf(hash)).toMatchObject([{ title: 'Better ranking' }]);
    titles.delete('chat-a');
    expect(await chatsOf(hash)).toMatchObject([{ title: 'Ranking', deleted: true }]);
});

test('the register of a repository that is gone is cleared a month after its last commit', async () => {
    await write('chat-a', 'score.ts', 'ONE\ntwo\n');
    await panelCommit({ stageAll: true });

    const dir = join(home, 'commit-chats');
    const [name] = await readdir(dir);
    const { mtimeMs } = await stat(join(dir, name!));

    expect((await sweepCommitChats(home, mtimeMs + 40 * DAY, NO_STOP)).files).toBe(0);
    await rm(repo, { recursive: true, force: true });
    expect((await sweepCommitChats(home, mtimeMs + 20 * DAY, NO_STOP)).files).toBe(0);
    expect((await sweepCommitChats(home, mtimeMs + 40 * DAY, NO_STOP)).files).toBe(1);
});
