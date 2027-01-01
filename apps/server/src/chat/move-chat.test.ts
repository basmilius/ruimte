import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChatStore, claudeProjectSlug } from '@adecore/agents/chat';
import { createClaudeProvider } from '@adecore/agents/providers';
import { FakeWatch, ManualClock } from '@adecore/agents/testing';
import type { ChatMovePayload } from '@ruimte/contracts';
import { MachineHome } from '../disk/machine-home.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { OUTSIDE_CHECKOUT, privateFileOnDisk, projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { claudeApiConfigDir, createAnthropicClaudeApiProvider } from '../providers/anthropic-claude-api-provider.ts';
import { AnthropicClaudeApiService } from '../providers/anthropic-claude-api-service.ts';
import { SnoozeStore } from '../push/snoozes.ts';
import { bootTestDaemon, invokeTool, itemsOf, type TestDaemon } from '../testing/test-daemon.ts';
import { emptySnoozes, NO_ARTIFACTS, NO_PROPOSALS } from '../wiring/chat-move-test-helpers.ts';
import { chatMoveDeps, chatMover, type ChatMoveWiring } from '../wiring/chat-move.ts';
import { sayAndSettle } from './lead-chat-test-helpers.ts';
import { moveChat, type MoveChatDeps } from './move-chat.ts';
import { MoveJournal } from './move-journal.ts';
import { moveOwnFiles } from './own-files.ts';
import { dropEmptyMark, newScratchChat } from './scratch-project.ts';

const FAILED = new Error('injected');

describe('moving a chat from Chats into a project', () => {
    let root: string;
    let store: ProjectStore;
    let daemon: TestDaemon;
    let chatId: string;
    let chatsId: string;
    let ownFolder: string;
    let sessionId: string;
    let journal: MoveJournal;
    let claudeApi: AnthropicClaudeApiService;

    const wiring = (): ChatMoveWiring => ({
        ...daemon,
        store,
        lineage: daemon.lineage,
        outbox: daemon.outbox,
        machineHome: new MachineHome(store.home),
        journal,
        snoozes: emptySnoozes(),
        proposals: NO_PROPOSALS,
        artifacts: NO_ARTIFACTS
    });

    const deps = (override: (base: MoveChatDeps) => Partial<MoveChatDeps> = () => ({})): MoveChatDeps => {
        const base = chatMoveDeps(wiring()).move;
        return { ...base, ...override(base) };
    };

    const make = (name: string, extra: Partial<Extract<ChatMovePayload['to'], { folder: string }>> = {}): ChatMovePayload['to'] => ({
        folder: join(root, name),
        name,
        createFolder: true,
        initGit: false,
        ...extra
    });

    const say = (id: string, text: string): Promise<void> => sayAndSettle(daemon, id, text);

    /* Where Claude Code would keep the conversation of the chat while it works in Chats. */
    const transcriptDir = (): string => join(daemon.chats.claudeProjectsDir, claudeProjectSlug(ownFolder));

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'ruimte-move-chat-'));
        const home = join(root, 'home');
        store = new ProjectStore(home, projectLinks(), projectOverlays(home), new FakeWatch());
        journal = new MoveJournal(home);
        claudeApi = new AnthropicClaudeApiService(async () => Response.json({ data: [{ id: 'claude-sonnet-example', line: 'sonnet' }] }));
        await claudeApi.load(home);
        await claudeApi.configure('sk-ant-test-only');
        daemon = await bootTestDaemon({
            home,
            store,
            clock: new ManualClock(),
            providers: [createAnthropicClaudeApiProvider(claudeApi, createClaudeProvider())]
        });
        const made = await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
        chatId = made.viewId;
        chatsId = made.summary.projectId;
        ownFolder = join(store.scratchFolder, chatId);
        await daemon.chats.create({ chatId, provider: 'claude', cwd: ownFolder });
        await say(chatId, 'hello');
        sessionId = daemon.chats.get(chatId)!.info.agentSessionId!;
        await mkdir(join(transcriptDir(), sessionId), { recursive: true });
        await writeFile(join(transcriptDir(), `${sessionId}.jsonl`), '{"type":"user"}\n');
        await writeFile(join(ownFolder, 'notes.md'), 'notes');
        // Written in, so the view is listed: the mark of an empty chat goes with the first message.
        await dropEmptyMark(store, chatId);
    });

    afterEach(async () => {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    });

    const viewIds = async (projectId: string): Promise<string[]> => (await store.read(projectId)).views.map((view) => view.id);

    /* The project the moves below make in `vinyl`, which stays when a move fails. */
    const vinylId = async (): Promise<string> => (await store.known()).find((project) => project.folder === join(root, 'vinyl'))!.projectId;

    /* A move into `vinyl` whose own files cannot move: the last step fails, after the Chats write. */
    const failingFiles = (extra: Partial<MoveChatDeps> = {}): Promise<unknown> =>
        moveChat(
            { chatId, to: make('vinyl'), ownFiles: 'move' },
            deps(() => ({ moveOwnFiles: () => Promise.reject(FAILED), ...extra }))
        );

    /* A move into `vinyl` whose second project write, the one to Chats, fails. */
    const failingChatsWrite = (): Promise<unknown> => {
        let writes = 0;
        return moveChat(
            { chatId, to: make('vinyl'), ownFiles: 'move' },
            deps((base) => ({
                projects: {
                    ...base.projects,
                    mutate: (projectId, apply) => {
                        writes += 1;
                        return writes === 2 ? Promise.reject(FAILED) : base.projects.mutate(projectId, apply);
                    }
                }
            }))
        );
    };

    /* What a failed move has to leave exactly as it was. */
    const expectUntouched = async (): Promise<void> => {
        expect(daemon.chats.get(chatId)!.info.cwd).toBe(ownFolder);
        expect(await viewIds(chatsId)).toContain(chatId);
        expect(await readdir(transcriptDir())).toEqual(expect.arrayContaining([`${sessionId}.jsonl`, sessionId]));
        expect(await readFile(join(ownFolder, 'notes.md'), 'utf8')).toBe('notes');
        expect(daemon.lineage.projectOf(chatId)).toBeNull();
    };

    test('makes a project in a new folder and puts the chat, its conversation and its files in it', async () => {
        const folder = join(root, 'vinyl');
        const initialized: string[] = [];
        const initGit = async (target: string): Promise<void> => {
            initialized.push(target);
        };
        const result = await moveChat(
            { chatId, to: make('vinyl', { initGit: true }), ownFiles: 'move' },
            deps(() => ({ initGit }))
        );

        expect(result).toMatchObject({ viewId: chatId, ownFilesLeftAt: null, summary: { name: 'vinyl', folder } });
        expect(initialized).toEqual([folder]);
        expect(await readFile(join(folder, 'notes.md'), 'utf8')).toBe('notes');
        expect(existsSync(ownFolder)).toBe(false);

        const [view] = (await store.read(result.summary.projectId)).views;
        expect(view).toMatchObject({ kind: 'chat', id: chatId });
        expect(view!.kind === 'chat' && 'cwd' in view.node).toBe(false);
        expect(await viewIds(chatsId)).not.toContain(chatId);
        expect(store.index.locate(chatId)?.projectId).toBe(result.summary.projectId);
        expect(await readdir(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(await realpath(folder))))).toEqual(
            expect.arrayContaining([`${sessionId}.jsonl`, sessionId])
        );

        const chat = daemon.chats.get(chatId)!;
        expect(chat.info.cwd).toBe(folder);
        expect(chat.thread.list().findLast((item) => item.kind === 'note')).toMatchObject({ text: 'Moved from Chats to vinyl.' });
        expect(store.holdersOf(result.summary.projectId)).toEqual([]);
    });

    test("leaves the chat's image behind, whose file stays in the folder of Chats", async () => {
        const image = { light: { digest: 'a'.repeat(64), ext: 'png' } };
        await store.mutate(chatsId, (content) => ({
            content: { ...content, views: content.views.map((view) => (view.id === chatId ? { ...view, iconImage: image } : view)) },
            result: undefined
        }));
        const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());

        const [view] = (await store.read(result.summary.projectId)).views;
        expect(view).toMatchObject({ kind: 'chat', id: chatId });
        expect(view).not.toHaveProperty('iconImage');
    });

    test('writes the move down while it runs and drops it once the move is whole or put back', async () => {
        const seen: number[] = [];
        await moveChat(
            { chatId, to: make('vinyl'), ownFiles: 'move' },
            deps((base) => ({
                projects: {
                    ...base.projects,
                    mutate: (projectId, apply) => {
                        seen.push(journal.pending().length);
                        return base.projects.mutate(projectId, apply);
                    }
                }
            }))
        );
        expect(seen).toEqual([1, 1]);
        expect(journal.pending()).toEqual([]);
        const second = (await newScratchChat(store, {}, OUTSIDE_CHECKOUT)).viewId;
        await daemon.chats.create({ chatId: second, provider: 'claude', cwd: join(store.scratchFolder, second) });
        await expect(
            moveChat(
                { chatId: second, to: make('other'), ownFiles: 'move' },
                deps(() => ({ moveOwnFiles: () => Promise.reject(FAILED) }))
            )
        ).rejects.toBe(FAILED);
        expect(journal.pending()).toEqual([]);
    });

    test('the next turn resumes the same session, and its agent is told the new folder', async () => {
        const folder = join(root, 'vinyl');
        await moveChat({ chatId, to: make('vinyl'), ownFiles: 'leave' }, deps());
        const before = daemon.claude.started.length;
        await say(chatId, 'where am I');
        const started = daemon.claude.started.slice(before);
        expect(started).toHaveLength(1);
        expect(started[0]!.argv).toContain(`--resume=${sessionId}`);
        const reply = itemsOf(daemon, chatId).findLast((item) => item.kind === 'assistant');
        expect(reply).toMatchObject({ text: expect.stringContaining(`Your working directory is now ${folder}`) });
        expect(daemon.chats.get(chatId)!.info).toMatchObject({ cwd: folder, agentSessionId: sessionId });
    });

    test('leaves the own files where they are and says so', async () => {
        const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'leave' }, deps());
        expect(result.ownFilesLeftAt).toBe(ownFolder);
        expect(await readFile(join(ownFolder, 'notes.md'), 'utf8')).toBe('notes');
        expect(existsSync(join(root, 'vinyl', 'notes.md'))).toBe(false);
        expect(itemsOf(daemon, chatId).findLast((item) => item.kind === 'note')).toMatchObject({
            text: `Moved from Chats to vinyl. Its own files stay in ${ownFolder}.`
        });
    });

    test('moves into the project the registry has for the folder instead of opening it again', async () => {
        const folder = join(root, 'repo');
        await mkdir(folder);
        const existing = await store.openProject({ folder });
        store.release(existing.summary.projectId);
        let made = 0;
        const result = await moveChat(
            { chatId, to: { folder, name: 'Other name', createFolder: false, initGit: false }, ownFiles: 'leave' },
            deps((base) => ({
                projects: {
                    ...base.projects,
                    make: (payload) => {
                        made += 1;
                        return base.projects.make(payload);
                    }
                }
            }))
        );
        expect(made).toBe(0);
        expect(result.summary.projectId).toBe(existing.summary.projectId);
        expect(await viewIds(existing.summary.projectId)).toEqual([chatId]);
    });

    test('moves into a project named by its id', async () => {
        const folder = join(root, 'repo');
        await mkdir(folder);
        const existing = await store.openProject({ folder });
        store.release(existing.summary.projectId);
        const result = await moveChat({ chatId, to: { projectId: existing.summary.projectId }, ownFiles: 'leave' }, deps());
        expect(result.summary.folder).toBe(folder);
        expect(daemon.chats.get(chatId)!.info.cwd).toBe(folder);
    });

    test('refuses a name the target holds before anything moved or was made', async () => {
        const folder = join(root, 'repo');
        await mkdir(folder);
        await writeFile(join(folder, 'notes.md'), 'theirs');
        const before = (await store.known()).length;
        await expect(moveChat({ chatId, to: { folder, name: 'repo', createFolder: false, initGit: false }, ownFiles: 'move' }, deps())).rejects.toMatchObject({
            code: 'files-conflict'
        });
        expect((await store.known()).length).toBe(before);
        expect(await readFile(join(folder, 'notes.md'), 'utf8')).toBe('theirs');
        await expectUntouched();
    });

    test("refuses the folder of Chats and another chat's own folder", async () => {
        const other = join(store.scratchFolder, 'chat-other');
        await mkdir(other);
        for (const folder of [other, join(other, 'sub'), store.scratchFolder]) {
            await expect(moveChat({ chatId, to: { folder, name: 'x', createFolder: true, initGit: false }, ownFiles: 'leave' }, deps())).rejects.toMatchObject({
                code: 'move-failed'
            });
        }
        expect(existsSync(join(other, 'sub'))).toBe(false);
        await expectUntouched();
    });

    test("refuses a folder that holds the machine's own state", async () => {
        const state = join(store.home, 'chats');
        await mkdir(state, { recursive: true });
        await expect(
            moveChat({ chatId, to: { folder: state, name: 'x', createFolder: false, initGit: false }, ownFiles: 'leave' }, deps())
        ).rejects.toMatchObject({
            code: 'machine-state'
        });
        await expectUntouched();
    });

    test('refuses with the sentence of the reason and moves nothing', async () => {
        await daemon.lineage.put({ projectId: chatsId, nodeId: chatId, openedBy: 'chat-0', depth: 1, agent: true });
        await expect(moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps())).rejects.toMatchObject({
            code: 'move-refused',
            message: expect.stringContaining('an agent started it')
        });
        expect(existsSync(join(root, 'vinyl'))).toBe(false);
    });

    test('a chat that is working is refused', async () => {
        await daemon.chats.send(chatId, 'ask: which color');
        await daemon.until(() => daemon.chats.get(chatId)?.info.status === 'needs-you');
        await expect(moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps())).rejects.toMatchObject({ code: 'move-refused' });
        expect(existsSync(join(root, 'vinyl'))).toBe(false);
    });

    test('a chat that cannot be relocated is refused before a folder, a repository or a project is made', async () => {
        daemon.chats.holdForPerson(chatId, 'some-card');
        const folder = join(root, 'vinyl');
        const before = (await store.known()).length;
        const refused = await moveChat(
            { chatId, to: make('vinyl', { initGit: true }), ownFiles: 'move' },
            deps(() => ({ refusal: () => null }))
        ).catch((e: unknown) => e);
        expect(refused).toMatchObject({
            code: 'move-refused',
            message: 'This chat is still working. Stop it or wait for it to finish, then try again'
        });
        expect((refused as Error).message).not.toContain(chatId);
        expect(existsSync(folder)).toBe(false);
        expect((await store.known()).length).toBe(before);
        await expectUntouched();
    });

    test('a project places the chat at every moment of the move', async () => {
        const seen: Array<string | null> = [];
        const result = await moveChat(
            { chatId, to: make('vinyl'), ownFiles: 'move' },
            deps((base) => ({
                projects: {
                    ...base.projects,
                    mutate: async (projectId, apply) => {
                        seen.push(store.index.locate(chatId)?.projectId ?? null);
                        const done = await base.projects.mutate(projectId, apply);
                        seen.push(store.index.locate(chatId)?.projectId ?? null);
                        return done;
                    }
                }
            }))
        );
        expect(seen).toHaveLength(4);
        expect(seen).not.toContain(null);
        expect(store.index.locate(chatId)?.projectId).toBe(result.summary.projectId);
    });

    test('the write that takes the view out of Chats cancels no task, ends no agents and owes nothing', async () => {
        const before = daemon.enqueued.length;
        await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
        await daemon.pruned();
        expect(daemon.enqueued).toHaveLength(before);
        expect(daemon.outbox.list()).toEqual([]);
        expect(daemon.tasks.involving(chatId)).toEqual([]);
    });

    test("a fork's lineage record survives with the project of the target", async () => {
        await daemon.lineage.put({ projectId: chatsId, nodeId: chatId, openedBy: 'chat-original', depth: 0, agent: true, relation: 'fork' });
        expect(daemon.lineage.projectOf(chatId)).toBe(chatsId);
        const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
        await daemon.pruned();
        expect(daemon.lineage.projectOf(chatId)).toBe(result.summary.projectId);
        expect(daemon.lineage.forkedFrom(chatId)).toBe('chat-original');
    });

    test('a fork nobody wrote in keeps its record and its conversation', async () => {
        const forkId = (await newScratchChat(store, {}, OUTSIDE_CHECKOUT)).viewId;
        const forkFolder = join(store.scratchFolder, forkId);
        const original = daemon.chats.get(chatId)!;
        const items = original.thread.list();
        const turn = items.findLast((item) => item.kind === 'turn')!;
        const forkSession = 'unspoken-fork-session';
        await daemon.chats.writeRecord(
            forkId,
            {
                ...original.info,
                chatId: forkId,
                cwd: forkFolder,
                agentSessionId: forkSession,
                forkOf: { chatId, turnId: turn.id, at: 1_800_000_000_000 }
            },
            items
        );
        const transcript = join(daemon.chats.claudeProjectsDir, claudeProjectSlug(forkFolder), `${forkSession}.jsonl`);
        await mkdir(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(forkFolder)), { recursive: true });
        await writeFile(transcript, 'inherited conversation\n');
        await daemon.lineage.put({ projectId: chatsId, nodeId: forkId, openedBy: chatId, depth: 0, agent: true, relation: 'fork' });
        expect(daemon.chats.get(forkId)).toBeUndefined();
        expect((await new ChatStore(store.home).read(forkId))!.items.filter((item) => item.kind === 'turn').map((item) => item.id)).toEqual([turn.id]);
        const result = await moveChat({ chatId: forkId, to: make('vinyl'), ownFiles: 'move' }, deps());
        await daemon.pruned();
        expect(await daemon.chats.hasStored(forkId)).toBe(true);
        expect(daemon.lineage.forkedFrom(forkId)).toBe(chatId);
        expect(daemon.lineage.projectOf(forkId)).toBe(result.summary.projectId);
        expect((await new ChatStore(store.home).read(forkId))!.items.filter((item) => item.kind === 'turn').map((item) => item.id)).toEqual([turn.id]);
        expect(
            await readFile(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(await realpath(join(root, 'vinyl'))), `${forkSession}.jsonl`), 'utf8')
        ).toBe('inherited conversation\n');
    });

    test("a Claude API chat takes its conversation along in the Claude API's own config folder", async () => {
        const apiId = (await newScratchChat(store, { provider: 'anthropic-claude-api' }, OUTSIDE_CHECKOUT)).viewId;
        const apiFolder = join(store.scratchFolder, apiId);
        await daemon.chats.create({ chatId: apiId, provider: 'anthropic-claude-api', cwd: apiFolder });
        await say(apiId, 'hello');
        await dropEmptyMark(store, apiId);
        const apiSession = daemon.chats.get(apiId)!.info.agentSessionId!;
        const projects = join(claudeApiConfigDir(claudeApi), 'projects');
        await mkdir(join(projects, claudeProjectSlug(apiFolder)), { recursive: true });
        await writeFile(join(projects, claudeProjectSlug(apiFolder), `${apiSession}.jsonl`), '{"type":"user"}\n');

        await moveChat({ chatId: apiId, to: make('vinyl'), ownFiles: 'leave' }, deps());

        // The move names the folder by its real path, as the project registry does.
        expect(existsSync(join(projects, claudeProjectSlug(await realpath(join(root, 'vinyl'))), `${apiSession}.jsonl`))).toBe(true);
        expect(existsSync(join(projects, claudeProjectSlug(apiFolder), `${apiSession}.jsonl`))).toBe(false);
        expect(existsSync(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(join(root, 'vinyl'))))).toBe(false);
    });

    test('a Codex chat has no conversation file to move', async () => {
        const codexId = (await newScratchChat(store, { provider: 'codex' }, OUTSIDE_CHECKOUT)).viewId;
        await daemon.chats.create({ chatId: codexId, provider: 'codex', cwd: join(store.scratchFolder, codexId) });
        await say(codexId, 'hello');
        await dropEmptyMark(store, codexId);
        let moved = 0;
        await moveChat(
            { chatId: codexId, to: make('vinyl'), ownFiles: 'leave' },
            deps(() => ({
                moveTranscript: () => {
                    moved += 1;
                    return Promise.reject(FAILED);
                }
            }))
        );
        expect(moved).toBe(0);
        expect(daemon.chats.get(codexId)!.info.cwd).toBe(join(root, 'vinyl'));
    });

    describe('with agents the chat opened', () => {
        const DESIGN = '.ruimte/private/designs/sleeve';
        let childId: string;
        let taskId: string;
        let childSession: string;

        const conversationsIn = (folder: string): Promise<string[]> => readdir(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(folder)));

        beforeEach(async () => {
            const lines = await invokeTool(daemon, chatId, 'agent_start', { cli: 'claude', task: 'Count', prompt: 'count sleeves' });
            [childId, , , , , taskId] = lines[0]!.split('\t') as [string, string, string, string, string, string];
            await daemon.until(() => daemon.tasks.get(taskId)?.wake === 'sent');
            await daemon.worker.settled();
            await daemon.until(() => daemon.chats.get(chatId)?.info.status === 'idle');
            await store.hiddenAgents.put({
                projectId: chatsId,
                openedBy: childId,
                node: { ...store.hiddenAgents.get(childId)!.node, id: 'chat-designer', title: 'Designer' },
                design: DESIGN
            });
            await daemon.lineage.put({ projectId: chatsId, nodeId: 'chat-designer', openedBy: childId, depth: 2, agent: true });
            await mkdir(join(store.scratchFolder, DESIGN), { recursive: true });
            await writeFile(join(store.scratchFolder, DESIGN, 'index.html'), '<p>sleeve</p>');
            childSession = daemon.chats.get(childId)!.info.agentSessionId!;
            await mkdir(join(daemon.chats.claudeProjectsDir, claudeProjectSlug(await realpath(store.scratchFolder))), { recursive: true });
            await writeFile(
                join(daemon.chats.claudeProjectsDir, claudeProjectSlug(await realpath(store.scratchFolder)), `${childSession}.jsonl`),
                '{"type":"user"}\n'
            );
        });

        test('takes them, their tasks, their conversations and their designs to the project', async () => {
            const { move } = chatMoveDeps(wiring());
            const told: unknown[] = [];
            daemon.movedTasks.subscribe('client', (event) => told.push(event));
            const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, move);
            await daemon.pruned();
            const { projectId } = result.summary;
            expect(told).toMatchObject([{ event: 'task.changed', payload: { task: { id: taskId, projectId } } }]);
            const folder = join(root, 'vinyl');

            expect(store.hiddenAgents.inProject(chatsId)).toEqual([]);
            expect(store.hiddenAgents.openedUnder(projectId, chatId).map((agent) => agent.node.id)).toEqual([childId, 'chat-designer']);
            expect(store.index.locate(childId)).toMatchObject({ projectId, folder, standing: 'hidden' });
            expect([daemon.lineage.projectOf(childId), daemon.lineage.madeBy(childId)]).toEqual([projectId, chatId]);
            expect(daemon.lineage.madeBy('chat-designer')).toBe(childId);
            expect(daemon.movedTasks.ofProject(projectId)).toMatchObject([{ id: taskId, projectId, status: 'done' }]);
            expect(daemon.movedTasks.ofProject(chatsId)).toEqual([]);
            expect(daemon.chats.get(childId)!.info.cwd).toBe(folder);
            expect(await conversationsIn(await realpath(folder))).toContain(`${childSession}.jsonl`);
            expect(await readFile(join(folder, DESIGN, 'index.html'), 'utf8')).toBe('<p>sleeve</p>');
            expect(journal.pending()).toEqual([]);
        });

        test('keeps their tasks through a later change of Chats, and gives them new work in the project', async () => {
            await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
            await daemon.pruned();
            expect(daemon.tasks.get(taskId)).toMatchObject({ status: 'done', childId });

            await invokeTool(daemon, chatId, 'task_new', { id: childId, title: 'Again', prompt: 'count again' });
            await daemon.until(() => daemon.tasks.involving(childId).filter((task) => task.status === 'done').length === 2);
        });

        test('leaves them in Chats when the move is taken back', async () => {
            await expect(failingFiles()).rejects.toBe(FAILED);
            await daemon.pruned();
            expect(store.hiddenAgents.openedUnder(chatsId, chatId).map((agent) => agent.node.id)).toEqual([childId, 'chat-designer']);
            expect(store.hiddenAgents.get('chat-designer')?.design).toBe(DESIGN);
            expect([daemon.lineage.projectOf(childId), daemon.lineage.projectOf('chat-designer')]).toEqual([chatsId, chatsId]);
            expect(await readFile(join(store.scratchFolder, DESIGN, 'index.html'), 'utf8')).toBe('<p>sleeve</p>');
            expect(daemon.tasks.get(taskId)).toMatchObject({ status: 'done' });
            expect(daemon.chats.get(childId)!.info.cwd).toBe(store.scratchFolder);
        });

        test('an agent that cannot follow keeps the chat in Chats', async () => {
            await expect(
                moveChat(
                    { chatId, to: make('vinyl'), ownFiles: 'move' },
                    deps((base) => ({
                        chats: {
                            ...base.chats,
                            relocate: (id, cwd, during) => (id === childId ? Promise.reject(FAILED) : base.chats.relocate(id, cwd, during))
                        }
                    }))
                )
            ).rejects.toBe(FAILED);
            await expectUntouched();
            expect(store.hiddenAgents.openedUnder(chatsId, chatId).map((agent) => agent.node.id)).toEqual([childId, 'chat-designer']);
            expect(journal.pending()).toEqual([]);
        });

        test('a message to an agent on its way waits, and is answered in the project', async () => {
            await moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'move' },
                deps((base) => ({
                    projects: {
                        ...base.projects,
                        mutate: async (projectId, apply) => {
                            if (projectId === chatsId) {
                                await daemon.chats.send(childId, 'write: marker.txt here');
                            }
                            return base.projects.mutate(projectId, apply);
                        }
                    }
                }))
            );
            await daemon.until(() => existsSync(join(root, 'vinyl', 'marker.txt')));
            expect(existsSync(join(store.scratchFolder, 'marker.txt'))).toBe(false);
        });

        test('keeps the result of a task in the project once its agent is gone, until the chat is', async () => {
            const { summary } = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            await store.hiddenAgents.remove(new Set([childId]));
            await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
            await daemon.pruned();
            expect(daemon.movedTasks.ofProject(summary.projectId).map((task) => task.id)).toEqual([taskId]);
            expect(daemon.movedTasks.ofProject(chatsId)).toEqual([]);

            await store.mutate(summary.projectId, (content) => ({ content: { ...content, views: [] }, result: undefined }));
            await daemon.until(() => daemon.tasks.get(taskId) === undefined);
        });

        test('takes a message along that waits for an agent', async () => {
            await daemon.notices.put({ projectId: chatsId, targetId: childId, from: chatId, fromTitle: 'Lead', text: 'the build is green' });
            await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            await daemon.pruned();
            expect(daemon.notices.waiting(childId)).toMatchObject([{ text: 'the build is green' }]);
        });

        test('gives two designs of one name a folder each, also when the first has no pages yet', async () => {
            await store.hiddenAgents.put({
                projectId: chatsId,
                openedBy: chatId,
                node: { ...store.hiddenAgents.get(childId)!.node, id: 'chat-early', title: 'Early' },
                design: '.ruimte/private/designs/other/sleeve'
            });
            await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            const folders = ['chat-early', 'chat-designer'].map((id) => store.hiddenAgents.get(id)?.design);
            expect(new Set(folders).size).toBe(2);
        });

        test('a stop halfway leaves the agents their lineage, and the next start takes all of them along', async () => {
            const target = await store.openProject({ folder: join(root, 'vinyl'), name: 'vinyl', createFolder: true });
            const to = target.summary.projectId;
            store.release(to);
            const designTo = '.ruimte/private/designs/sleeve';
            const [child, designer] = store.hiddenAgents.openedUnder(chatsId, chatId);
            await journal.begin({ chatId, to, folder: join(root, 'vinyl'), agents: [{ agent: child! }, { agent: designer!, designTo }] });
            const view = (await store.read(chatsId)).views.find((entry) => entry.id === chatId)!;
            await store.mutate(to, (content) => ({ content: { ...content, views: [view] }, result: undefined }));
            // Only the first agent arrived, its lineage still names Chats, and the pages went ahead of the record.
            await store.hiddenAgents.rehome([{ ...child!, projectId: to }]);
            await mkdir(join(root, 'vinyl', designTo), { recursive: true });
            await rename(join(store.scratchFolder, DESIGN, 'index.html'), join(root, 'vinyl', designTo, 'index.html'));
            await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
            await daemon.pruned();
            expect(daemon.lineage.madeBy(childId)).toBe(chatId);

            expect(await chatMover(wiring()).repair()).toEqual([chatId]);
            await daemon.pruned();
            expect(store.hiddenAgents.openedUnder(to, chatId).map((agent) => agent.node.id)).toEqual([childId, 'chat-designer']);
            expect(store.hiddenAgents.get('chat-designer')?.design).toBe(designTo);
            expect(await readdir(join(root, 'vinyl', designTo))).toEqual(['index.html']);
            expect([daemon.lineage.projectOf(childId), daemon.lineage.projectOf('chat-designer')]).toEqual([to, to]);
            expect(daemon.movedTasks.ofProject(to).map((task) => task.id)).toEqual([taskId]);
            expect(daemon.chats.get(childId)!.info.cwd).toBe(join(root, 'vinyl'));
            expect(journal.pending()).toEqual([]);
        });

        test('a design the next start cannot move keeps no other design in Chats', async () => {
            const target = await store.openProject({ folder: join(root, 'vinyl'), name: 'vinyl', createFolder: true });
            const to = target.summary.projectId;
            store.release(to);
            const label = '.ruimte/private/designs/label';
            const [child, designer] = store.hiddenAgents.openedUnder(chatsId, chatId);
            for (const folder of [join(store.scratchFolder, label), join(root, 'vinyl', label)]) {
                await mkdir(folder, { recursive: true });
                await writeFile(join(folder, 'index.html'), '<p>label</p>');
            }
            const agents = [
                { agent: { ...child!, design: label }, designTo: label },
                { agent: designer!, designTo: DESIGN }
            ];
            await journal.begin({ chatId, to, folder: join(root, 'vinyl'), agents });
            const view = (await store.read(chatsId)).views.find((entry) => entry.id === chatId)!;
            await store.mutate(to, (content) => ({ content: { ...content, views: [view] }, result: undefined }));

            await chatMover(wiring()).repair();
            expect(await readdir(join(root, 'vinyl', DESIGN))).toEqual(['index.html']);
            expect(await readdir(join(store.scratchFolder, label))).toEqual(['index.html']);
            expect(journal.pending()).toHaveLength(1);
        });

        test('an agent that was out of memory goes on in Chats after a move that is taken back', async () => {
            expect(await daemon.chats.unloadIdle(childId)).toBe(true);
            expect(daemon.chats.get(childId)).toBeUndefined();
            await expect(failingFiles()).rejects.toBe(FAILED);
            await say(childId, 'write: marker.txt here');
            expect(await readFile(join(store.scratchFolder, 'marker.txt'), 'utf8')).toBe('here\n');
        });

        test('a move that is taken back leaves a task that was given in the project there', async () => {
            const { summary } = await store.openProject({ folder: join(root, 'vinyl'), name: 'vinyl', createFolder: true });
            const task = await daemon.tasks.open({ projectId: summary.projectId, parentId: chatId, childId: 'chat-there', title: 'There', prompt: 'x' }, 1);
            await daemon.tasks.settle(task.id, 'done', null, 2);
            await expect(failingFiles()).rejects.toBe(FAILED);
            expect(daemon.movedTasks.ofProject(summary.projectId).map(({ id }) => id)).toEqual([task.id]);
        });

        test('tells a design agent the folder its pages have in the project', async () => {
            await mkdir(join(root, 'vinyl', DESIGN), { recursive: true });
            await store.hiddenAgents.put({ ...store.hiddenAgents.get(childId)!, design: DESIGN });
            await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            const design = store.hiddenAgents.get(childId)!.design!;
            expect(design).not.toBe(DESIGN);
            await say(childId, 'go on');
            expect(JSON.stringify(itemsOf(daemon, childId).at(-1))).toContain(`The pages of your design are now in \`${design}\``);
        });

        test('tells an agent its files stay in the folder of Chats it worked in', async () => {
            await moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps());
            await say(childId, 'go on');
            expect(JSON.stringify(itemsOf(daemon, childId).at(-1))).toContain(`Files you made earlier are still in ${store.scratchFolder}.`);
        });

        test('refuses while an agent stands on a canvas of Chats or works in a worktree', async () => {
            const refused = { code: 'move-refused', message: expect.stringContaining('on a canvas of Chats or in a worktree') };
            const child = store.hiddenAgents.get(childId)!;
            await store.hiddenAgents.put({ ...child, node: { ...child.node, cwd: join(root, 'worktree') } });
            await expect(moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps())).rejects.toMatchObject(refused);
            await store.hiddenAgents.put(child);

            const lines = await invokeTool(daemon, chatId, 'view_new', { kind: 'canvas', name: 'Board' });
            await invokeTool(daemon, chatId, 'agent_start', { cli: 'claude', view: lines[0]!.split('\t')[0], task: 'Draw', prompt: 'draw' });
            await daemon.until(() => daemon.tasks.all().every((task) => task.wake === 'sent'));
            await daemon.worker.settled();
            await daemon.until(() => daemon.chats.get(chatId)?.info.status === 'idle');
            await expect(moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps())).rejects.toMatchObject(refused);
        });

        test('refuses while one of them works', async () => {
            await daemon.chats.send(childId, 'ask: which color');
            await daemon.until(() => daemon.chats.get(childId)?.info.status === 'needs-you');
            await expect(moveChat({ chatId, to: make('vinyl'), ownFiles: 'move' }, deps())).rejects.toMatchObject({
                code: 'move-refused',
                message: expect.stringContaining('still working')
            });
            expect(existsSync(join(root, 'vinyl'))).toBe(false);
        });
    });

    describe('a step that fails undoes every step before it', () => {
        test('after the conversation moved, a refusal that came meanwhile', async () => {
            let calls = 0;
            await expect(
                moveChat(
                    { chatId, to: make('vinyl'), ownFiles: 'move' },
                    deps((base) => ({
                        refusal: (id) => {
                            calls += 1;
                            return calls >= 3 ? { reason: 'messages' } : base.refusal(id);
                        }
                    }))
                )
            ).rejects.toMatchObject({ code: 'move-refused' });
            await expectUntouched();
        });

        test('after the target was written, a Chats write that fails', async () => {
            await expect(failingChatsWrite()).rejects.toBe(FAILED);
            await expectUntouched();
            expect(await viewIds(await vinylId())).toEqual([]);
        });

        test("after a fork's lineage moved, a Chats write that fails", async () => {
            await daemon.lineage.put({ projectId: chatsId, nodeId: chatId, openedBy: 'chat-original', depth: 0, agent: true, relation: 'fork' });
            await expect(failingChatsWrite()).rejects.toBe(FAILED);
            expect(daemon.lineage.projectOf(chatId)).toBe(chatsId);
            expect(daemon.chats.get(chatId)!.info.cwd).toBe(ownFolder);
            expect(await viewIds(chatsId)).toContain(chatId);
        });

        test('after the Chats write, the files that cannot move', async () => {
            await daemon.lineage.put({ projectId: chatsId, nodeId: chatId, openedBy: 'chat-original', depth: 0, agent: true, relation: 'fork' });
            await expect(failingFiles()).rejects.toBe(FAILED);
            expect(daemon.lineage.projectOf(chatId)).toBe(chatsId);
            expect(daemon.chats.get(chatId)!.info.cwd).toBe(ownFolder);
            expect(await viewIds(chatsId)).toContain(chatId);
            expect(await readdir(transcriptDir())).toEqual(expect.arrayContaining([`${sessionId}.jsonl`, sessionId]));
            expect(await readFile(join(ownFolder, 'notes.md'), 'utf8')).toBe('notes');
            expect(await viewIds(await vinylId())).toEqual([]);
        });

        test('the chat keeps working in its old folder afterwards', async () => {
            await expect(failingFiles()).rejects.toBe(FAILED);
            await say(chatId, 'write: marker.txt here');
            expect(await readFile(join(ownFolder, 'marker.txt'), 'utf8')).toBe('here\n');
        });
    });

    for (const another of [false, true]) {
        test(`the node fields a newer Ruimte keeps one person go along ${another ? 'and stay in Chats while another node needs them' : 'and leave Chats when unused'}`, async () => {
            const second = another ? (await newScratchChat(store, {}, OUTSIDE_CHECKOUT)).viewId : null;
            const privateFile = join(store.scratchFolder, '.ruimte', 'private', 'project.json');
            const file = JSON.parse(await readFile(privateFile, 'utf8')) as {
                views: Array<{ id: string; node: Record<string, unknown> }>;
                overlayFields?: string[];
            };
            file.overlayFields = ['pinnedAt'];
            file.views = file.views.map((view) =>
                view.id === chatId || view.id === second ? { ...view, node: { ...view.node, pinnedAt: view.id === chatId ? 7 : 9 } } : view
            );
            await writeFile(privateFile, JSON.stringify(file));
            const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'leave' }, deps());

            const target = await privateFileOnDisk(join(root, 'vinyl'));
            expect(target.overlayFields).toEqual(['pinnedAt']);
            expect(target.views.find((view) => view.id === chatId)).toMatchObject({ node: { pinnedAt: 7 } });
            const remaining = await privateFileOnDisk(store.scratchFolder);
            expect(remaining.overlayFields ?? []).toEqual(another ? ['pinnedAt'] : []);
            if (another) {
                expect(remaining.views.find((view) => view.id === second)).toMatchObject({ node: { pinnedAt: 9 } });
            }
            expect(result.viewId).toBe(chatId);
        });
    }

    test("the person's flag on the chat moves with it", async () => {
        await store.mutate(chatsId, (content) => ({ content: { ...content, flags: { [chatId]: 'red' } }, result: undefined }));
        const result = await moveChat({ chatId, to: make('vinyl'), ownFiles: 'leave' }, deps());
        expect((await store.read(result.summary.projectId)).flags).toEqual({ [chatId]: 'red' });
        expect((await store.read(chatsId)).flags ?? {}).toEqual({});
    });

    test('a failed move leaves the flag in Chats and none in the target', async () => {
        await store.mutate(chatsId, (content) => ({ content: { ...content, flags: { [chatId]: 'red' } }, result: undefined }));
        await expect(failingFiles()).rejects.toBe(FAILED);
        expect((await store.read(chatsId)).flags).toEqual({ [chatId]: 'red' });
        expect((await store.read(await vinylId())).flags ?? {}).toEqual({});
    });

    test('keeps the place of the chat among the others when a Chats write has to be undone', async () => {
        const second = (await newScratchChat(store, {}, OUTSIDE_CHECKOUT)).viewId;
        const order = await viewIds(chatsId);
        await expect(failingFiles()).rejects.toBe(FAILED);
        expect(await viewIds(chatsId)).toEqual(order);
        expect(order).toContain(second);
    });
    describe('after the work is done', () => {
        test('a journal that cannot be dropped does not undo the move', async () => {
            const result = await moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'move' },
                deps(() => ({ journal: { begin: () => Promise.resolve(), end: () => Promise.reject(FAILED) } }))
            );
            expect(await viewIds(result.summary.projectId)).toEqual([chatId]);
            expect(await viewIds(chatsId)).not.toContain(chatId);
            expect(daemon.chats.get(chatId)!.info.cwd).toBe(join(root, 'vinyl'));
        });

        test('a successful move is told as done once the chat is in its project', async () => {
            const told: string[] = [];
            await moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'move' },
                deps(() => ({ moved: (id) => void told.push(id) }))
            );
            expect(told).toEqual([chatId]);
        });

        test('a move that failed before the chat was in its project tells nothing', async () => {
            const told: string[] = [];
            await expect(failingFiles({ moved: (id) => void told.push(id) })).rejects.toBe(FAILED);
            expect(told).toEqual([]);
        });

        test('a record that cannot take the new folder takes nothing back and leaves the journal for the next start', async () => {
            const told: string[] = [];
            await expect(
                moveChat(
                    { chatId, to: make('vinyl'), ownFiles: 'move' },
                    deps((base) => ({
                        moved: (id) => void told.push(id),
                        chats: {
                            ...base.chats,
                            relocate: async (id, cwd, during) => {
                                await base.chats.relocate(id, cwd, during);
                                throw FAILED;
                            }
                        }
                    }))
                )
            ).rejects.toMatchObject({ code: 'move-failed', message: expect.stringContaining('tries again at the next start') });
            expect(told).toEqual([chatId]);
            const targetId = await vinylId();
            expect(await viewIds(targetId)).toEqual([chatId]);
            expect(await viewIds(chatsId)).not.toContain(chatId);
            expect(journal.pending()).toEqual([expect.objectContaining({ chatId, to: targetId })]);
        });

        test('a summary that cannot be read still answers with the project to follow the chat into', async () => {
            const result = await moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'leave' },
                deps((base) => ({ projects: { ...base.projects, summary: () => Promise.reject(FAILED) } }))
            );
            expect(result).toMatchObject({ viewId: chatId, summary: { name: 'vinyl', folder: join(root, 'vinyl') } });
            expect(result.summary.projectId).toBe(await vinylId());
        });
    });

    test('a message that came after the last look but before the Chats write stops the move and puts everything back', async () => {
        await expect(
            moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'move' },
                deps((base) => ({ refusal: (id, moving) => (moving === undefined ? base.refusal(id) : { reason: 'messages' }) }))
            )
        ).rejects.toMatchObject({ code: 'move-refused' });
        await expectUntouched();
    });

    test('a link into Chats is Chats', async () => {
        const other = join(store.scratchFolder, 'chat-other');
        await mkdir(other);
        const link = join(root, 'link');
        await symlink(other, link);
        for (const folder of [link, join(link, 'sub')]) {
            await expect(moveChat({ chatId, to: { folder, name: 'x', createFolder: true, initGit: false }, ownFiles: 'leave' }, deps())).rejects.toMatchObject({
                code: 'move-failed'
            });
        }
        await expectUntouched();
    });

    describe('a snooze on the chat', () => {
        const snoozes = (): SnoozeStore => new SnoozeStore({ clock: new ManualClock() });

        test('goes to the project with the chat', async () => {
            const store2 = snoozes();
            store2.set(chatsId, chatId, 10 ** 15);
            const result = await moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'leave' },
                deps(() => ({ snoozes: store2 }))
            );
            expect(store2.list()).toEqual([{ projectId: result.summary.projectId, nodeId: chatId, until: 10 ** 15 }]);
        });

        test('stays in Chats when the move is taken back', async () => {
            const store2 = snoozes();
            store2.set(chatsId, chatId, 10 ** 15);
            await expect(failingFiles({ snoozes: store2 })).rejects.toBe(FAILED);
            expect(store2.list()).toEqual([{ projectId: chatsId, nodeId: chatId, until: 10 ** 15 }]);
        });
    });

    describe('while the chat is on its way', () => {
        test('it cannot be forked, summarized or continued on another account', async () => {
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => (release = resolve));
            let reached: () => void = () => undefined;
            const inside = new Promise<void>((resolve) => (reached = resolve));
            const moving = moveChat(
                { chatId, to: make('vinyl'), ownFiles: 'move' },
                deps(() => ({
                    moveOwnFiles: async (from, to) => {
                        reached();
                        await gate;
                        return moveOwnFiles(from, to);
                    }
                }))
            );
            await inside;
            const turnId = itemsOf(daemon, chatId).find((item) => item.kind === 'turn')!.id;
            for (const [type, payload] of [
                ['chat.fork', { chatId, turnId }],
                ['chat.summarize', { chatId }],
                ['chat.continueOn', { chatId, account: 'other' }]
            ] as const) {
                expect(await daemon.request(type, payload)).toMatchObject({ ok: false, error: { code: 'chat-busy' } });
            }
            release();
            await moving;
        });
    });
});
