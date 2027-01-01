import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ManualClock } from '@adecore/agents/testing';
import { moveChat } from '../chat/move-chat.ts';
import { MoveJournal } from '../chat/move-journal.ts';
import { newScratchChat } from '../chat/scratch-project.ts';
import { MachineHome } from '../disk/machine-home.ts';
import { projectOverlays } from '../projects/overlays.ts';
import { OUTSIDE_CHECKOUT, projectLinks } from '../projects/project-file-test-helpers.ts';
import { ProjectProposals } from '../projects/project-proposals.ts';
import { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, type TestDaemon } from '../testing/test-daemon.ts';
import { emptySnoozes, NO_ARTIFACTS, NO_PROPOSALS } from './chat-move-test-helpers.ts';
import { chatMoveDeps, chatMover, type ChatMoveWiring } from './chat-move.ts';

describe('what the machine says about moving a chat', () => {
    let root: string;
    let store: ProjectStore;
    let daemon: TestDaemon;
    let chatId: string;
    let chatsId: string;

    const wiring = (proposals: ChatMoveWiring['proposals'] = NO_PROPOSALS, artifacts: ChatMoveWiring['artifacts'] = NO_ARTIFACTS): ChatMoveWiring => ({
        ...daemon,
        store,
        lineage: daemon.lineage,
        outbox: daemon.outbox,
        machineHome: new MachineHome(store.home),
        journal: new MoveJournal(store.home),
        snoozes: emptySnoozes(),
        proposals,
        artifacts
    });
    const moves = () => chatMover(wiring());

    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'ruimte-move-info-'));
        const home = join(root, 'home');
        store = new ProjectStore(home, projectLinks(), projectOverlays(home));
        daemon = await bootTestDaemon({ home, store, clock: new ManualClock() });
        const made = await newScratchChat(store, {}, OUTSIDE_CHECKOUT);
        chatId = made.viewId;
        chatsId = made.summary.projectId;
        await daemon.chats.create({ chatId, provider: 'claude', cwd: join(store.scratchFolder, chatId) });
        await writeFile(join(store.scratchFolder, chatId, 'notes.md'), 'x');
    });

    afterEach(async () => {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    });

    test('lists the own files of a quiet chat in Chats and refuses nothing', async () => {
        const info = await moves().info({ chatId });
        expect(info.ownFiles).toEqual({ folder: join(store.scratchFolder, chatId), count: 1, names: ['notes.md'] });
        expect(info.refusal).toBeNull();
        expect(info.newFolderParent).not.toBe('');
    });

    test('lists no folder for an id that climbs out of the scratch folder', async () => {
        for (const id of ['..', '../..', '../../../../etc']) {
            const info = await moves().info({ chatId: id });
            expect(info).toMatchObject({ refusal: { reason: 'not-in-chats' }, folders: [], ownFiles: { folder: '', count: 0, names: [] }, conflicts: [] });
        }
    });

    test("refuses to look into a folder that holds the machine's own state, and allows a project folder", async () => {
        const state = join(store.home, 'chats');
        await mkdir(state, { recursive: true });
        const into = (folder: string) => ({ chatId, to: { folder, name: 'X', createFolder: false, initGit: false } });
        await expect(moves().info(into(state))).rejects.toMatchObject({ code: 'machine-state' });
        const project = join(root, 'vinyl');
        await mkdir(project);
        await writeFile(join(project, 'notes.md'), 'y');
        expect((await moves().info(into(project))).conflicts).toEqual(['notes.md']);
    });

    test('refuses a chat an agent opened', async () => {
        await daemon.lineage.put({ projectId: 'p1', nodeId: chatId, openedBy: 'chat-0', depth: 1, agent: true });
        expect((await moves().info({ chatId })).refusal).toEqual({ reason: 'agents' });
    });

    test('refuses for a terminal agent only while its CLI works, not once the CLI left its shell', async () => {
        await store.hiddenAgents.put({
            projectId: chatsId,
            openedBy: chatId,
            node: { id: 'term-1', kind: 'terminal', title: 'Terminal', x: 0, y: 0, w: 1, h: 1 }
        });
        const answers: unknown[] = [];
        for (const status of ['running', 'needs-you', 'idle', 'error', null]) {
            const agent = status === null ? null : { status };
            const spy = spyOn(daemon.sessions, 'get').mockReturnValue({ exited: false, agent } as never);
            answers.push((await moves().info({ chatId })).refusal?.reason ?? null);
            spy.mockRestore();
        }
        expect(answers).toEqual(['tasks', 'tasks', null, null, null]);
    });

    test('refuses a chat whose status is idle while work goes on', async () => {
        const session = daemon.chats.get(chatId)!;
        const patches = [
            { delegating: true },
            { background: [{ id: 'b1', kind: 'shell', label: 'dev server' }] },
            { goal: { objective: 'ship', status: 'active' } },
            { requests: [{ id: 'r1', kind: 'question' }] },
            { queue: [{ id: 'q1', text: 'later' }] }
        ];
        for (const patch of patches) {
            session.thread.patchInfo(patch as never);
            expect((await moves().info({ chatId })).refusal).toEqual({ reason: 'working' });
            session.thread.patchInfo({ delegating: false, background: [], goal: undefined, requests: [], queue: [] } as never);
        }
        expect((await moves().info({ chatId })).refusal).toBeNull();
    });

    test('lets a fork and the chat it was forked from go: a fork record is no agent', async () => {
        await daemon.lineage.put({ projectId: 'p1', nodeId: chatId, openedBy: 'chat-original', depth: 0, agent: true, relation: 'fork' });
        await daemon.lineage.put({ projectId: 'p1', nodeId: 'chat-fork-of-it', openedBy: chatId, depth: 0, agent: true, relation: 'fork' });
        expect(daemon.lineage.forkedFrom(chatId)).toBe('chat-original');
        expect(daemon.lineage.forksOf(chatId)).toEqual(['chat-fork-of-it']);
        expect((await moves().info({ chatId })).refusal).toBeNull();
    });

    test('refuses a chat that is not a view of Chats', async () => {
        const folder = join(root, 'repo');
        await mkdir(folder);
        const opened = await store.openProject({ folder });
        await store.mutate(opened.summary.projectId, (content) => ({
            content: { ...content, views: [...content.views, { kind: 'chat', id: 'chat-elsewhere', name: 'Elsewhere', node: {} }] },
            result: undefined
        }));
        expect((await moves().info({ chatId: 'chat-elsewhere' })).refusal).toEqual({ reason: 'not-in-chats' });
    });

    describe('moving the chat that holds a card of its own suggestion', () => {
        let proposals: ProjectProposals;

        /* The fake CLI echoes what it heard, preamble included. */
        const lastReply = (): string | undefined =>
            daemon.chats
                .get(chatId)
                ?.thread.list()
                .flatMap((item) => (item.kind === 'assistant' ? [item.text] : []))
                .at(-1);

        beforeEach(() => {
            proposals = new ProjectProposals({
                chats: { hold: (id, key) => void daemon.chats.holdForPerson(id, key), release: (id, key) => daemon.chats.releaseHold(id, key) },
                answered: (id, wake) => void daemon.link.oweAnswer(id, wake)
            });
            proposals.ask({ chatId, name: 'Vinyl', reason: 'It grew' });
        });

        test('makes the project, settles the card as moved and frees the chat', async () => {
            expect(daemon.chats.get(chatId)?.info.status).toBe('needs-you');
            expect((await chatMover(wiring(proposals)).info({ chatId })).refusal).toBeNull();
            expect((await moves().info({ chatId })).refusal).toEqual({ reason: 'working' });
            const folder = join(root, 'vinyl');
            const result = await chatMover(wiring(proposals)).move({
                chatId,
                to: { folder, name: 'Vinyl', createFolder: true, initGit: false },
                ownFiles: 'leave'
            });
            expect(result.summary.folder).toBe(folder);
            expect(daemon.chats.get(chatId)?.info.cwd).toBe(folder);
            expect(proposals.stands(chatId)).toBe(false);
            expect(daemon.chats.get(chatId)?.thread.held).toBe(false);
            expect(daemon.chats.get(chatId)?.info.status).not.toBe('needs-you');
        });

        test('says the chat moved once it stands in its new project, so what it saved to Output is found there', async () => {
            const places: (string | undefined)[] = [];
            const artifacts = { chatMoved: (id: string) => places.push(store.index.locate(id)?.projectId) };
            const { summary } = await chatMover(wiring(proposals, artifacts)).move({
                chatId,
                to: { folder: join(root, 'vinyl'), name: 'Vinyl', createFolder: true, initGit: false },
                ownFiles: 'leave'
            });

            expect(places).toEqual([summary.projectId]);
        });

        test('wakes the chat once in its new project, with the move in the preamble of that turn', async () => {
            const owed = spyOn(daemon.link, 'enqueue');
            const folder = join(root, 'vinyl');
            const result = await chatMover(wiring(proposals)).move({
                chatId,
                to: { folder, name: 'Vinyl', createFolder: true, initGit: false },
                ownFiles: 'leave'
            });

            // What it was asked to deliver and not what still waits, since the worker may have delivered it already.
            await daemon.until(() => owed.mock.calls.length > 0);
            expect(owed.mock.calls).toMatchObject([[result.summary.projectId, chatId, { kind: 'deliver-answer' }]]);

            const answered = () =>
                daemon.chats
                    .get(chatId)
                    ?.thread.list()
                    .filter((item) => item.kind === 'turn' && item.label === 'Project: confirmed') ?? [];

            await daemon.until(() => answered().some((turn) => turn.kind === 'turn' && turn.state === 'done'));
            await daemon.worker.settled();
            expect(answered()).toMatchObject([{ origin: 'agent' }]);
            expect(lastReply()).toContain('Confirmed: this chat is now the project Vinyl.');
            expect(lastReply()).toContain(`Your working directory is now ${folder}`);
            expect(daemon.outbox.list()).toEqual([]);
        });

        test('a decline wakes the chat where it is, once', async () => {
            expect(proposals.decline(proposals.list()[0]!.proposalId)).toBe(true);

            const declined = () =>
                daemon.chats
                    .get(chatId)
                    ?.thread.list()
                    .filter((item) => item.kind === 'turn' && item.label === 'Project: declined') ?? [];

            await daemon.until(() => declined().some((turn) => turn.kind === 'turn' && turn.state === 'done'));
            await daemon.worker.settled();
            expect(declined()).toHaveLength(1);
            expect(lastReply()).toBe('echo: Declined: make this chat the project Vinyl. Nothing changed.');
            expect(daemon.chats.get(chatId)?.info.cwd).toBe(join(store.scratchFolder, chatId));
        });

        test('a move that is whole but could not save the folder settles the card, since nothing holds the chat any more', async () => {
            const folder = join(root, 'vinyl');
            const base = chatMoveDeps(wiring(proposals)).move;
            await expect(
                moveChat(
                    { chatId, to: { folder, name: 'Vinyl', createFolder: true, initGit: false }, ownFiles: 'leave' },
                    {
                        ...base,
                        chats: {
                            ...base.chats,
                            relocate: async (id, cwd, during) => {
                                await base.chats.relocate(id, cwd, during);
                                throw new Error('injected');
                            }
                        }
                    }
                )
            ).rejects.toMatchObject({ code: 'move-failed' });
            expect(proposals.stands(chatId)).toBe(false);
            expect(daemon.chats.get(chatId)?.thread.held).toBe(false);
        });

        test('a move that fails after the hold was let go puts the hold back', async () => {
            const folder = join(root, 'vinyl');
            const failing = chatMoveDeps(wiring(proposals)).move;
            await expect(
                moveChat(
                    { chatId, to: { folder, name: 'Vinyl', createFolder: true, initGit: false }, ownFiles: 'move' },
                    {
                        ...failing,
                        moveOwnFiles: async () => {
                            throw new Error('injected');
                        }
                    }
                )
            ).rejects.toThrow('injected');
            expect(proposals.stands(chatId)).toBe(true);
            expect(daemon.chats.get(chatId)?.thread.held).toBe(true);
            expect(daemon.chats.get(chatId)?.info.status).toBe('needs-you');
            expect(daemon.chats.get(chatId)?.info.cwd).toBe(join(store.scratchFolder, chatId));
        });
    });
});
