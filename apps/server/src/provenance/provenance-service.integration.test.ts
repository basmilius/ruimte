import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent } from '@adecore/agents/host';
import type { ChatToolItem, ChatTurnItem, ProvenanceRun } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { Checkpoints } from '../git/checkpoints.ts';
import { gitIn, repoTemplate, type RepoTemplate } from '../git/test-repo.ts';
import type { SessionEvent } from '../wire.ts';
import { ProvenanceService, type ProvenanceChat } from './provenance-service.ts';
import { ProvenanceStore } from './provenance-store.ts';

const SCORE = [
    'export function scoreCandidate(c: Candidate) {',
    '    return c.hits;',
    '}',
    '',
    'export function rank(list: Candidate[]) {',
    '    return list;',
    '}',
    ''
].join('\n');
const DAY_MS = 24 * 60 * 60 * 1000;

let template: RepoTemplate;
const cleanups: string[] = [];

beforeAll(async () => {
    template = await repoTemplate('provenance', async (root) => {
        await gitIn(root, ['init', '--quiet', '--initial-branch=main']);
        await writeFile(join(root, 'score.ts'), SCORE);
        await gitIn(root, ['add', '.']);
        await gitIn(root, ['commit', '--quiet', '--message', 'init']);
    });
});

afterAll(async () => {
    await template.dispose();
});

afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

interface Setup {
    home: string;
    repo: string;
    service: ProvenanceService;
    heard: SessionEvent[];
    clock: { now: number };
    /* Starts a turn the way the chat does: its tree is taken before the agent writes. */
    startTurn(turnId: string, prompt?: string): Promise<void>;
    tool(turnId: string, name: string, input: Record<string, unknown>, extra?: Partial<ChatToolItem>): void;
    edit(turnId: string, oldString: string, newString: string): void;
    endTurn(turnId: string, settled?: boolean): Promise<void>;
    write(name: string, text: string): Promise<void>;
}

async function setup(options: { project?: boolean; git?: boolean; open?: (repo: string, home: string) => Promise<string> } = {}): Promise<Setup> {
    const folder = options.git === false ? await mkdtemp(join(tmpdir(), 'provenance-plain-')) : await template.copy();
    if (options.git === false) {
        await writeFile(join(folder, 'score.ts'), SCORE);
    }
    const home = await mkdtemp(join(tmpdir(), 'provenance-home-'));
    cleanups.push(folder, home);
    const repo = options.open === undefined ? folder : await options.open(folder, home);
    const checkpoints = new Checkpoints(home, new MachineHome(home));
    const trees = new Map<string, string>();
    const prompts = new Map<string, string>();
    const turns: string[] = [];
    const clock = { now: 1_800_000_000_000 };
    const chat: ProvenanceChat = {
        provider: 'claude',
        cwd: repo,
        checkpointOf: (turnId) => trees.get(turnId),
        headsOf: () => undefined,
        turnNumberOf: (turnId) => turns.indexOf(turnId) + 1 || null,
        promptOf: (turnId) => prompts.get(turnId) ?? null
    };
    const service = new ProvenanceService({
        home,
        locate: () => (options.project === false ? null : { projectId: 'p1', folder: repo }),
        folderOf: (projectId) => (projectId === 'p1' ? repo : null),
        projectIds: () => ['p1'],
        holders: () => ['client-1'],
        chat: () => chat,
        now: () => clock.now
    });
    const heard: SessionEvent[] = [];
    service.subscribe('client-1', (event) => heard.push(event));
    const send = (item: ChatToolItem | ChatTurnItem): void =>
        service.consume({ event: 'chat.event', payload: { chatId: 'chat-a', event: { type: 'item', item } } } as AgentEvent);
    let toolIds = 0;
    const tool: Setup['tool'] = (turnId, name, input, extra = {}) => {
        send({
            id: `tool-${toolIds}`,
            createdAt: 1,
            turnId,
            kind: 'tool',
            toolUseId: `tool-${toolIds++}`,
            name,
            input,
            output: null,
            state: 'done',
            parentToolUseId: null,
            ...extra
        });
    };
    return {
        home,
        repo,
        service,
        heard,
        clock,
        async startTurn(turnId, prompt = 'Add rankCandidates') {
            turns.push(turnId);
            prompts.set(turnId, prompt);
            const tree = await checkpoints.take(repo);
            if (tree !== null) {
                trees.set(turnId, tree);
            }
        },
        tool,
        edit(turnId, oldString, newString) {
            tool(turnId, 'Edit', { file_path: join(repo, 'score.ts'), old_string: oldString, new_string: newString });
        },
        async endTurn(turnId, settled = true) {
            const tree = trees.get(turnId);
            const item: ChatTurnItem = {
                id: turnId,
                createdAt: 1,
                turnId,
                kind: 'turn',
                state: 'done',
                endedAt: 2,
                costUsd: 0,
                ...(tree === undefined ? {} : { checkpoint: tree })
            };
            send(item);
            if (settled && tree !== undefined) {
                const answer = await checkpoints.settle(repo, tree);
                send({ ...item, checkpointDiff: answer!.diff, checkpointAfter: answer!.after });
            }
        },
        write: (name, text) => writeFile(join(repo, name), text)
    };
}

function spans(runs: readonly ProvenanceRun[]): Array<[number, number]> {
    return runs.map((run) => [run.start, run.end]);
}

describe('the recorder', () => {
    test('a Claude Edit marks the lines it wrote, with what it replaced, the prompt and the turn', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return c.hits;', '    const hits = c.hits;\n    return hits * 2;'));
        t.tool('turn-1', 'Edit', {
            file_path: join(t.repo, 'score.ts'),
            old_string: '    return c.hits;',
            new_string: '    const hits = c.hits;\n    return hits * 2;'
        });
        await t.service.idle();

        const read = await t.service.read('p1', join(t.repo, 'score.ts'));
        expect(spans(read.runs)).toEqual([[2, 3]]);
        expect(read.runs[0]).toMatchObject({
            chatId: 'chat-a',
            turnId: 'turn-1',
            turn: 1,
            provider: 'claude',
            promptExcerpt: 'Add rankCandidates',
            review: 'pending',
            via: 'tool',
            before: ['    return c.hits;']
        });
        expect(read.lines).toBe(8);
        expect(t.heard.map((event) => event.event)).toEqual(['provenance.changed']);
        expect(t.heard[0]!.payload).toMatchObject({ projectId: 'p1', chatId: 'chat-a', turnId: 'turn-1', live: true });
    });

    test('a Write over an existing file marks only the lines that changed', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        const next = SCORE.replace('c.hits', 'c.hits + 1').replace('return list;', 'return list.slice();');
        await t.write('score.ts', next);
        t.tool('turn-1', 'Write', { file_path: join(t.repo, 'score.ts'), content: next });
        await t.service.idle();

        expect(spans((await t.service.read('p1', join(t.repo, 'score.ts'))).runs)).toEqual([
            [2, 2],
            [6, 6]
        ]);
    });

    test('a Write that creates a file marks all of it', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('new.ts', 'one\ntwo\nthree\n');
        t.tool('turn-1', 'Write', { file_path: join(t.repo, 'new.ts'), content: 'one\ntwo\nthree\n' });
        await t.service.idle();

        const runs = (await t.service.read('p1', join(t.repo, 'new.ts'))).runs;
        expect(spans(runs)).toEqual([[1, 3]]);
        expect(runs[0]!.before).toBeUndefined();
    });

    test('a Codex patch is found by the lines of its unified diff', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return list;', '    return list.sort();'));
        const diff = '@@ -5,3 +5,3 @@\n export function rank(list: Candidate[]) {\n-    return list;\n+    return list.sort();\n }\n';
        t.tool('turn-1', 'ApplyPatch', { summary: 'score.ts' }, { changes: [{ path: join(t.repo, 'score.ts'), kind: 'update', diff }] });
        await t.service.idle();

        const runs = (await t.service.read('p1', join(t.repo, 'score.ts'))).runs;
        expect(spans(runs)).toEqual([[6, 6]]);
        expect(runs[0]!.before).toEqual(['    return list;']);
    });

    test("a person's own edit in the same file is not taken for the agent's", async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write(
            'score.ts',
            SCORE.replace('    return c.hits;', '    return c.hits * 2;').replace('export function rank(', '// sorted by score\nexport function rank(')
        );
        t.edit('turn-1', '    return c.hits;', '    return c.hits * 2;');
        await t.service.idle();

        expect(spans((await t.service.read('p1', join(t.repo, 'score.ts'))).runs)).toEqual([[2, 2]]);
    });

    test('a second edit of the same turn adds its own run next to the first', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        const first = SCORE.replace('    return c.hits;', '    return c.hits * 2;');
        await t.write('score.ts', first);
        t.edit('turn-1', '    return c.hits;', '    return c.hits * 2;');
        const second = first.replace('    return list;', '    return list.slice();');
        await t.write('score.ts', second);
        t.edit('turn-1', '    return list;', '    return list.slice();');
        await t.service.idle();

        expect(spans((await t.service.read('p1', join(t.repo, 'score.ts'))).runs)).toEqual([
            [2, 2],
            [6, 6]
        ]);
    });

    test('a shell edit only the checkpoint shows is noted when the turn settles, and said to be a guess', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return list;', '    return [...list];'));
        await t.endTurn('turn-1');
        await t.service.idle();

        const runs = (await t.service.read('p1', join(t.repo, 'score.ts'))).runs;
        expect(spans(runs)).toEqual([[6, 6]]);
        expect(runs[0]).toMatchObject({ via: 'checkpoint', before: ['    return list;'], turn: 1 });
    });

    test('lines a tool call marked are not marked a second time by the checkpoint', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return c.hits;', '    return c.hits * 2;'));
        t.edit('turn-1', '    return c.hits;', '    return c.hits * 2;');
        await t.endTurn('turn-1');
        await t.service.idle();

        const runs = (await t.service.read('p1', join(t.repo, 'score.ts'))).runs;
        expect(runs.map((run) => run.via)).toEqual(['tool']);
    });

    test('a turn that ends tells the clients the file is no longer live', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return c.hits;', '    return c.hits * 2;'));
        t.edit('turn-1', '    return c.hits;', '    return c.hits * 2;');
        await t.endTurn('turn-1', false);
        await t.service.idle();

        expect(t.heard.map((event) => (event.event === 'provenance.changed' ? event.payload.live : null))).toEqual([true, false]);
    });

    test('a tool call that is still running says the file is being written, and writes nothing yet', async () => {
        const t = await setup();
        await t.startTurn('turn-1');
        t.tool('turn-1', 'Edit', { file_path: join(t.repo, 'score.ts'), old_string: 'a', new_string: 'b' }, { state: 'running' });
        await t.service.idle();

        expect(t.heard).toHaveLength(1);
        expect((await t.service.read('p1', join(t.repo, 'score.ts'))).runs).toEqual([]);
    });

    test('a chat no project holds, a file outside the folder and a failed call note nothing', async () => {
        const t = await setup({ project: false });
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('c.hits', 'c.hits * 2'));
        t.edit('turn-1', 'c.hits', 'c.hits * 2');
        await t.service.idle();
        expect(t.heard).toEqual([]);

        const inProject = await setup();
        await inProject.startTurn('turn-1');
        inProject.tool('turn-1', 'Edit', { file_path: '/elsewhere/score.ts', old_string: 'a', new_string: 'b' });
        inProject.tool('turn-1', 'Edit', { file_path: join(inProject.repo, 'score.ts'), old_string: 'a', new_string: 'b' }, { state: 'error' });
        await inProject.service.idle();
        expect(inProject.heard).toEqual([]);
    });
});

describe('a folder without git', () => {
    test('an edit is found by the lines it added, and the next one by what changed since the record', async () => {
        const t = await setup({ git: false });
        await t.startTurn('turn-1');
        const first = SCORE.replace('    return c.hits;', '    return c.hits * 2;');
        await t.write('score.ts', first);
        t.edit('turn-1', '    return c.hits;', '    return c.hits * 2;');
        await t.service.idle();
        const second = first.replace('    return list;', '    return list.slice();').replace('rank(', 'rankAll(');
        await t.write('score.ts', second);
        t.edit('turn-1', '    return list;', '    return list.slice();');
        await t.service.idle();

        const runs = (await t.service.read('p1', join(t.repo, 'score.ts'))).runs;
        expect(spans(runs)).toEqual([
            [2, 2],
            [6, 6]
        ]);
        expect(runs[1]!.before).toEqual(['    return list;']);
    });
});

describe('a project opened through a symlink', () => {
    test.each(['', 'packages/app'])('gets the shell edits of its checkpoints and gives up what a commit holds (folder "%s")', async (inside) => {
        const t = await setup({
            open: async (repo, home) => {
                await mkdir(join(repo, inside), { recursive: true });
                await writeFile(join(repo, inside, 'score.ts'), SCORE);
                await gitIn(repo, ['add', '.']);
                await gitIn(repo, ['commit', '--quiet', '--allow-empty', '--message', 'app']);
                await symlink(join(repo, inside), join(home, 'linked'));

                return join(home, 'linked');
            }
        });
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return list;', '    return [...list];'));
        await t.endTurn('turn-1');
        await t.service.idle();
        const path = join(t.repo, 'score.ts');
        const { runs } = await t.service.read('p1', path);
        expect(spans(runs)).toEqual([[6, 6]]);
        expect(runs[0]).toMatchObject({ via: 'checkpoint', before: ['    return list;'] });

        await gitIn(t.repo, ['commit', '--quiet', '--all', '--message', 'copy']);
        expect((await t.service.read('p1', path)).runs).toEqual([]);
    });

    test('takes an edit the agent reports under the real path as its own, under the path the project has', async () => {
        const t = await setup({
            open: async (repo, home) => {
                await symlink(repo, join(home, 'linked'));

                return join(home, 'linked');
            }
        });
        const path = join(t.repo, 'score.ts');
        const input = { file_path: await realpath(path), old_string: '    return list;', new_string: '    return [...list];' };
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return list;', '    return [...list];'));
        t.tool('turn-1', 'Edit', input);
        await t.endTurn('turn-1');
        await t.service.idle();

        const { runs } = await t.service.read('p1', path);

        expect(spans(runs)).toEqual([[6, 6]]);
        expect(runs[0]).toMatchObject({ via: 'tool', before: ['    return list;'] });
        expect(t.heard.map((event) => event.payload)).toMatchObject([
            { path, live: true },
            { path, live: false }
        ]);
    });

    test('leaves a file outside the real folder alone', async () => {
        const t = await setup({
            open: async (repo, home) => {
                await mkdir(join(repo, 'app'));
                await symlink(join(repo, 'app'), join(home, 'linked'));

                return join(home, 'linked');
            }
        });
        const outside = join(await realpath(t.repo), '..', 'score.ts');
        await t.startTurn('turn-1');
        t.tool('turn-1', 'Edit', { file_path: outside, old_string: '    return list;', new_string: '    return [...list];' });
        await t.service.idle();

        expect(t.heard).toEqual([]);
    });

    test('names a new file in a new folder before it is there, and keeps nothing of one that is deleted', async () => {
        const t = await setup({
            open: async (repo, home) => {
                await symlink(repo, join(home, 'linked'));

                return join(home, 'linked');
            }
        });
        const path = join(t.repo, 'lib', 'new.ts');
        const input = { file_path: join(await realpath(t.repo), 'lib', 'new.ts'), content: 'new\n' };
        await t.startTurn('turn-1');
        t.tool('turn-1', 'Write', input, { toolUseId: 'write', state: 'running' });
        await t.service.idle();

        expect(t.heard.map((event) => event.payload)).toMatchObject([{ path, live: true }]);

        await mkdir(join(t.repo, 'lib'));
        await t.write('lib/new.ts', 'new\n');
        t.tool('turn-1', 'Write', input, { toolUseId: 'write' });
        await t.service.idle();

        expect((await t.service.read('p1', path)).runs).toMatchObject([{ start: 1, end: 1, via: 'tool' }]);

        await rm(join(t.repo, 'lib'), { recursive: true });
        t.tool('turn-1', 'fileChange', {}, { changes: [{ path: input.file_path, kind: 'delete', diff: '' }] });
        await t.service.idle();

        expect(await t.service.read('p1', path)).toEqual({ mtime: 0, lines: 0, runs: [] });
    });
});

describe('a symlink inside the project', () => {
    test('that leads out of it gets no provenance, as a folder, as a file or from a checkpoint', async () => {
        const t = await setup();
        const outside = join(t.home, 'outside');
        await mkdir(outside);
        await writeFile(join(outside, 'score.ts'), SCORE);
        await symlink(outside, join(t.repo, 'folder'));
        await t.startTurn('turn-1');
        // Made in the turn, so its checkpoint names the link as a file the turn changed.
        await symlink(join(outside, 'score.ts'), join(t.repo, 'file.ts'));
        await writeFile(join(outside, 'score.ts'), SCORE.replace('    return list;', '    return [...list];'));

        for (const name of ['folder/score.ts', 'file.ts']) {
            t.tool('turn-1', 'Edit', { file_path: join(t.repo, name), old_string: '    return list;', new_string: '    return [...list];' });
        }

        await t.endTurn('turn-1');
        await t.service.idle();

        expect(t.heard).toEqual([]);
        expect((await t.service.read('p1', join(t.repo, 'folder/score.ts'))).runs).toEqual([]);
        expect((await t.service.read('p1', join(t.repo, 'file.ts'))).runs).toEqual([]);
    });

    test('that stays in it counts for the file git changes', async () => {
        const t = await setup();
        await mkdir(join(t.repo, 'src'));
        await writeFile(join(t.repo, 'src/score.ts'), SCORE);
        await symlink('src', join(t.repo, 'alias'));
        await t.startTurn('turn-1');
        await t.write('src/score.ts', SCORE.replace('    return list;', '    return [...list];'));
        t.tool('turn-1', 'Edit', { file_path: join(t.repo, 'alias/score.ts'), old_string: '    return list;', new_string: '    return [...list];' });
        await t.endTurn('turn-1');
        await t.service.idle();

        expect((await t.service.read('p1', join(t.repo, 'src/score.ts'))).runs).toMatchObject([{ start: 6, end: 6, via: 'tool' }]);
    });
});

describe('what happens to a run afterwards', () => {
    async function withRun(): Promise<Setup & { path: string }> {
        const t = await setup();
        await t.startTurn('turn-1');
        await t.write('score.ts', SCORE.replace('    return list;', '    const sorted = [...list];\n    sorted.reverse();\n    return sorted.sort();'));
        t.tool('turn-1', 'Edit', {
            file_path: join(t.repo, 'score.ts'),
            old_string: '    return list;',
            new_string: '    const sorted = [...list];\n    sorted.reverse();\n    return sorted.sort();'
        });
        await t.service.idle();
        return { ...t, path: join(t.repo, 'score.ts') };
    }

    // How a run moves, splits and goes with an edit is runs.test.ts; here only what reaches the record and git.
    test('a commit hands the lines it holds to git blame, and lines it does not hold stay marked', async () => {
        const t = await withRun();
        await t.startTurn('turn-2', 'Rename it');
        const text = (await Bun.file(t.path).text()).replace('    return sorted.sort();', '    return sorted.sort().reverse();');
        await gitIn(t.repo, ['commit', '--quiet', '--all', '--message', 'sort']);
        await t.write('score.ts', text);
        t.tool('turn-2', 'Edit', { file_path: t.path, old_string: '    return sorted.sort();', new_string: '    return sorted.sort().reverse();' });
        await t.service.idle();

        const runs = (await t.service.read('p1', t.path)).runs;
        expect(runs.map((run) => [run.turnId, run.start, run.end])).toEqual([['turn-2', 8, 8]]);
    });

    test('runs older than thirty days are dropped', async () => {
        const t = await withRun();
        t.clock.now += 31 * DAY_MS;
        expect((await t.service.read('p1', t.path)).runs).toEqual([]);
    });

    test('a file that is gone loses its record', async () => {
        const t = await withRun();
        await unlink(t.path);
        expect(await t.service.read('p1', t.path)).toEqual({ mtime: 0, lines: 0, runs: [] });
    });

    // Windows keeps no read permission a mode could take away.
    test.skipIf(process.platform === 'win32')('a file or a record that cannot be read for a moment keeps its runs and what a person decided', async () => {
        const t = await withRun();
        const [run] = (await t.service.read('p1', t.path)).runs;
        await t.service.review('p1', t.path, [run!.id], 'kept');
        const store = new ProvenanceStore(t.home);
        const [stored] = await store.list('p1');
        const failed = spyOn(console, 'error').mockImplementation(() => undefined);

        try {
            for (const path of [t.path, join(t.home, 'provenance', 'p1', stored!.name)]) {
                await chmod(path, 0o000);
                t.edit('turn-1', '    return list;', '    return sorted;');
                await t.service.idle();
                await expect(t.service.read('p1', t.path)).rejects.toMatchObject({ code: 'EACCES' });
                expect(failed).toHaveBeenCalledWith(`Noting ${t.path} failed:`, expect.stringContaining('EACCES'));
                failed.mockClear();
                expect(await store.list('p1')).toHaveLength(path === t.path ? 1 : 0);
                await chmod(path, 0o600);
            }
        } finally {
            failed.mockRestore();
        }

        expect((await t.service.read('p1', t.path)).runs.map((entry) => [entry.id, entry.review])).toEqual([[run!.id, 'kept']]);
    });

    test('a review sets the state of every piece of a run and tells the clients', async () => {
        const t = await withRun();
        const [run] = (await t.service.read('p1', t.path)).runs;
        await t.write('score.ts', (await Bun.file(t.path).text()).replace('    sorted.reverse();', '    sorted.push(list[0]);'));
        const pieces = (await t.service.read('p1', t.path)).runs;
        expect(spans(pieces)).toEqual([
            [6, 6],
            [8, 8]
        ]);
        expect(pieces.map((piece) => piece.id)).toEqual([run!.id, run!.id]);
        t.heard.length = 0;

        expect(await t.service.review('p1', t.path, [run!.id], 'kept')).toBe(2);
        expect((await t.service.read('p1', t.path)).runs.map((entry) => entry.review)).toEqual(['kept', 'kept']);
        expect((await new ProvenanceStore(t.home).read('p1', t.path))!.runs.map((entry) => [entry.id, entry.review])).toEqual([
            [run!.id, 'kept'],
            [run!.id, 'kept']
        ]);
        expect(t.heard.map((event) => (event.event === 'provenance.changed' ? event.payload.live : null))).toEqual([false]);
    });

    test('forgetting a project drops the records of all its files and leaves nothing to read', async () => {
        const t = await withRun();
        expect((await t.service.read('p1', t.path)).runs).toHaveLength(1);

        await t.service.forget('p1');
        expect((await t.service.read('p1', t.path)).runs).toEqual([]);
        await t.service.forget('p1');
    });

    test('a client cannot ask about a path outside the project', async () => {
        const t = await withRun();
        await expect(t.service.read('p1', '/etc/hosts')).rejects.toMatchObject({ code: 'forbidden' });
        await expect(t.service.read('other', t.path)).rejects.toMatchObject({ code: 'forbidden' });
    });
});
