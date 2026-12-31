import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_MESSAGE_TURNS, WAITING_GRACE_MS } from '@adecore/agents/coordination';
import { fakeClaude, ManualClock, testAccounts, type FakeCli } from '@adecore/agents/testing';
import { WAITING_NOTE_PREFIX, type ChatInfo } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, invokeTool, itemsOf, releasedProject, stopAll, turnsOf, type TestDaemon } from '../testing/test-daemon.ts';
import { briefBehind } from './lead-chat-test-helpers.ts';

// The manual clock starts at 1 000 000 ms, so the fakes are told a reset ten minutes on, in seconds.
const LIMIT = 'limit:1600';
const CHAT = 'chat-lead';
const CODEX = 'chat-codex';
const OTHER = 'chat-other';
const WATCH = { id: 'b1', kind: 'shell' as const, description: 'Watch CI', command: 'gh run watch 42 --exit-status', startedAt: 1 };

const CONTENT = canvasContent([
    { id: CHAT, kind: 'chat', title: 'Lead', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
    { id: CODEX, kind: 'chat', title: 'Codex', x: 600, y: 0, w: 560, h: 640, provider: 'codex' },
    { id: OTHER, kind: 'chat', title: 'Other', x: 1200, y: 0, w: 560, h: 640, provider: 'claude' }
]);

let root: string;
let home: string;
let folder: string;
let personal: string;
let store: ProjectStore;
let projectId: string;
let clock: ManualClock;
let running: TestDaemon[];
/* What the CLI under the other account read. */
let heard: string[];

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-continue-on-', CONTENT));
    personal = join(root, 'claude_personal');
    clock = new ManualClock();
    running = [];
    heard = [];
});

afterEach(() => stopAll(running, store, root));

/* The other account has not hit its limit, so its CLI reads past the line that says so in the conversation it is handed. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            const spare = io.env.CLAUDE_CONFIG_DIR !== undefined;

            if (spare) {
                heard.push(line);
            }

            program.onLine(spare ? line.replaceAll('limit:', 'past limit:') : line);
        }
    };
};

async function boot(): Promise<TestDaemon> {
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home };
    const accounts = await testAccounts({
        home,
        env,
        accounts: {
            claude_personal: { kind: 'claude', label: 'Personal', home: personal },
            claude_spare: { kind: 'claude', label: 'Spare', home: join(root, 'claude_spare') },
            codex_work: { kind: 'codex', label: 'Work', home: '~/.codex', shadowHome: join(root, 'codex_work') }
        },
        folders: new Set([personal, join(root, 'claude_spare'), join(home, '.codex'), join(root, 'codex_work')])
    });
    const daemon = await bootTestDaemon({
        home,
        store,
        clock,
        installed: ['claude', 'codex'],
        accounts,
        env,
        claudeCli: briefBehind(claudeCli),
        machine: { resumeAtReset: true }
    });
    running.push(daemon);

    return daemon;
}

async function ask<Result = unknown>(daemon: TestDaemon, type: string, payload: unknown): Promise<Result> {
    const answer = await daemon.request(type, payload);
    expect(answer).toMatchObject({ ok: true });

    return (answer as { result: Result }).result;
}

const infoOf = (daemon: TestDaemon, chatId: string): ChatInfo => daemon.chats.get(chatId)!.info;
const waiting = (info: ChatInfo): string[] => (info.queue ?? []).map((message) => message.text);
const said = (daemon: TestDaemon, chatId: string): string[] => itemsOf(daemon, chatId).flatMap((item) => (item.kind === 'user' ? [item.text] : []));

/* A chat that stopped on a limit while two tasks waited behind that turn, the first with a file. */
async function limitedWithQueue(daemon: TestDaemon, chatId: string, provider: 'claude' | 'codex'): Promise<void> {
    await daemon.chats.create({ chatId, provider, cwd: folder });
    await ask(daemon, 'chat.send', { chatId, text: 'ask: Which color?' });
    await daemon.until(() => infoOf(daemon, chatId).status === 'needs-you');
    const attachments = [{ name: 'notes.txt', mime: 'text/plain', data: Buffer.from('red').toString('base64') }];
    await ask(daemon, 'chat.send', { chatId, text: LIMIT, delivery: 'queue' });
    await ask(daemon, 'chat.send', { chatId, text: 'Write the notes', delivery: 'queue', attachments });
    await ask(daemon, 'chat.send', { chatId, text: 'Tag the release', delivery: 'queue' });
    const [request] = infoOf(daemon, chatId).requests!;
    await ask(daemon, 'chat.answer', { chatId, requestId: request!.requestId, answers: { 'Which color?': 'Blue' } });
    await daemon.until(() => infoOf(daemon, chatId).activeTurnId === null && turnsOf(daemon, chatId).at(-1)?.limit !== undefined);
    expect(waiting(infoOf(daemon, chatId))).toEqual(['Write the notes', 'Tag the release']);
}

async function continueInFork(daemon: TestDaemon): Promise<string> {
    const { chatId } = await ask<{ chatId: string }>(daemon, 'chat.continueOn', { chatId: CHAT, account: 'claude_personal' });
    expect(chatId).not.toBe(CHAT);

    return chatId;
}

const atRest = (daemon: TestDaemon, chatId: string) => (): boolean => {
    const info = daemon.chats.get(chatId)?.info;

    return info !== undefined && info.activeTurnId === null && turnsOf(daemon, chatId).at(-1)?.state === 'done';
};

describe('the queue of a chat that goes on under another account', () => {
    test('goes along to the fork, which works it off after the turn it took over, and leaves the original', async () => {
        const daemon = await boot();
        await limitedWithQueue(daemon, CHAT, 'claude');
        const before = turnsOf(daemon, CHAT).length;
        const forkId = await continueInFork(daemon);

        expect(waiting(infoOf(daemon, CHAT))).toEqual([]);
        expect(infoOf(daemon, CHAT).queueStarted).toBeUndefined();
        await daemon.until(() => said(daemon, forkId).includes('Tag the release') && atRest(daemon, forkId)());

        expect(said(daemon, forkId).slice(-2)).toEqual(['Write the notes', 'Tag the release']);
        expect(
            turnsOf(daemon, forkId)
                .slice(before)
                .map((turn) => [turn.origin, turn.state])
        ).toEqual([
            ['agent', 'done'],
            ['user', 'done'],
            ['user', 'done']
        ]);
        expect(turnsOf(daemon, CHAT)).toHaveLength(before);

        // The fork has the file itself, so it stays when the original goes.
        const notes = itemsOf(daemon, forkId).find((item) => item.kind === 'user' && item.text === 'Write the notes');
        const [file] = notes?.kind === 'user' ? notes.attachments! : [];
        expect(file!.path).toContain(forkId);
        expect(await readFile(file!.path, 'utf8')).toBe('red');
    });

    test('stays paused in the fork when a person paused it', async () => {
        const daemon = await boot();
        await limitedWithQueue(daemon, CHAT, 'claude');
        daemon.chats.get(CHAT)!.stopQueue(true);
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));

        expect(infoOf(daemon, forkId)).toMatchObject({ queueStops: true });
        expect(waiting(infoOf(daemon, forkId))).toEqual(['Write the notes', 'Tag the release']);
        expect(waiting(infoOf(daemon, CHAT))).toEqual([]);
    });

    test('leaves out a message that was taken back while the fork was made', async () => {
        const daemon = await boot();
        await limitedWithQueue(daemon, CHAT, 'claude');
        const { core } = daemon.chatManager;
        const copySidecars = core.copySidecars.bind(core);
        core.copySidecars = async (...copied) => {
            const [first] = infoOf(daemon, CHAT).queue!;
            daemon.chats.get(CHAT)!.unqueue(first!.id);
            await copySidecars(...copied);
        };
        const forkId = await continueInFork(daemon);
        await daemon.until(() => said(daemon, forkId).includes('Tag the release') && atRest(daemon, forkId)());

        expect(said(daemon, forkId)).not.toContain('Write the notes');
    });

    test('goes on in the chat itself when the other account takes it over in place', async () => {
        const daemon = await boot();
        await limitedWithQueue(daemon, CODEX, 'codex');
        expect(await ask(daemon, 'chat.continueOn', { chatId: CODEX, account: 'codex_work' })).toEqual({ chatId: CODEX });
        await daemon.until(() => said(daemon, CODEX).includes('Tag the release') && atRest(daemon, CODEX)());

        expect(infoOf(daemon, CODEX).account).toBe('codex_work');
        expect(waiting(infoOf(daemon, CODEX))).toEqual([]);
    });
});

describe('what waits to wake a chat that goes on in a fork', () => {
    const owed = (daemon: TestDaemon) => daemon.outbox.list().filter((entry) => entry.target === CHAT);

    async function limited(daemon: TestDaemon): Promise<void> {
        await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: folder });
        await daemon.chats.send(CHAT, LIMIT);
        await daemon.until(() => infoOf(daemon, CHAT).activeTurnId === null && turnsOf(daemon, CHAT)[0]?.limit !== undefined);
        await daemon.until(() => owed(daemon).some((entry) => entry.kind === 'resume-limit'));
    }

    test('tells the fork what a restart took, and opens no turn in the original', async () => {
        const first = await boot();
        await limited(first);
        first.chats.get(CHAT)!.thread.patchInfo({ background: [WATCH] });
        await first.chats.save(CHAT);
        await first.stop();
        running = [];

        const daemon = await boot();
        await daemon.recovered(CHAT);
        await daemon.worker.settled();
        expect(
            owed(daemon)
                .map((entry) => entry.kind)
                .toSorted()
        ).toEqual(['deliver-lost-work', 'resume-limit']);

        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();

        expect(turnsOf(daemon, CHAT)).toHaveLength(1);
        expect(infoOf(daemon, CHAT).resumeAt).toBeUndefined();
        expect(owed(daemon)).toEqual([]);
        expect(turnsOf(daemon, forkId).map((turn) => turn.label)).toEqual([undefined, 'Continued on Personal']);
        expect(itemsOf(daemon, forkId).find((item) => item.id === 'lost:b1')).toMatchObject({ kind: 'note', text: expect.stringContaining(WATCH.command) });
        expect(heard.join('\n')).toContain(WATCH.command);
    });

    test('takes along a message of another agent and the answer to a card', async () => {
        const daemon = await boot();
        await limited(daemon);
        await daemon.notices.put({ projectId, targetId: CHAT, from: OTHER, fromTitle: 'Other', text: 'The build is green' });
        await daemon.link.enqueue(projectId, CHAT, { kind: 'deliver-message', payload: { from: OTHER } });
        await daemon.link.oweAnswer(CHAT, { text: 'The tunnel is on.', label: 'Tunnel confirmed' });
        await daemon.worker.settled();
        expect(turnsOf(daemon, CHAT)).toHaveLength(1);

        const forkId = await continueInFork(daemon);
        await daemon.until(() => turnsOf(daemon, forkId).length === 3 && atRest(daemon, forkId)());
        await daemon.worker.settled();

        expect(turnsOf(daemon, forkId).map((turn) => turn.label)).toEqual([undefined, 'Continued on Personal', 'Tunnel confirmed']);
        expect(itemsOf(daemon, forkId)).toContainEqual(
            expect.objectContaining({ kind: 'note', message: expect.objectContaining({ text: 'The build is green' }) })
        );
        expect(heard.join('\n')).toContain('The build is green');
        expect(daemon.notices.waiting(CHAT)).toEqual([]);
        expect(turnsOf(daemon, CHAT)).toHaveLength(1);
        expect(owed(daemon)).toEqual([]);
    });

    /* What another agent sends while `step` of Continue on is under way; it is delivered as any message, and then the step goes on. */
    async function continueWithMessage(daemon: TestDaemon, step: 'copy' | 'start'): Promise<string> {
        const notify = () => daemon.host.messages.notify({ projectId, targetId: CHAT, from: OTHER, fromTitle: 'Other', text: 'The build is green' });

        if (step === 'copy') {
            const { core } = daemon.chatManager;
            const copySidecars = core.copySidecars.bind(core);
            core.copySidecars = async (...copied) => {
                await notify();
                await copySidecars(...copied);
            };
        } else {
            const start = daemon.chatManager.continueInFork.bind(daemon.chatManager);
            daemon.chatManager.continueInFork = async (...started) => {
                await start(...started);
                await notify();
            };
        }

        return continueInFork(daemon);
    }

    const toldGreen = (daemon: TestDaemon, chatId: string): number =>
        itemsOf(daemon, chatId).filter((item) => item.kind === 'note' && item.message?.text === 'The build is green').length;

    test('wakes the fork for a message that arrives once its first turn runs, and never the original', async () => {
        const daemon = await boot();
        await limited(daemon);
        const forkId = await continueWithMessage(daemon, 'start');
        await daemon.until(() => turnsOf(daemon, forkId).length === 3 && atRest(daemon, forkId)());
        await daemon.worker.settled();

        expect(turnsOf(daemon, forkId).map((turn) => turn.label)).toEqual([undefined, 'Continued on Personal', 'Message from Other']);
        expect(toldGreen(daemon, forkId)).toBe(1);
        expect(heard.join('\n').split('sent you a message: The build is green')).toHaveLength(2);
        expect(daemon.notices.waiting(CHAT)).toEqual([]);
        expect(daemon.notices.waiting(forkId)).toEqual([]);
        expect(turnsOf(daemon, CHAT)).toHaveLength(1);
        expect(owed(daemon)).toEqual([]);
    });

    test('gives the fork a message that arrives while it is made, also when no resume keeps the original asleep', async () => {
        const daemon = await boot();
        await limited(daemon);
        await daemon.setSwitches({ resumeAtReset: false });
        daemon.chats.get(CHAT)!.lapseResume();
        await daemon.worker.settled();
        const forkId = await continueWithMessage(daemon, 'copy');
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();

        expect(turnsOf(daemon, forkId).map((turn) => turn.label)).toEqual([undefined, 'Continued on Personal']);
        expect(toldGreen(daemon, forkId)).toBe(1);
        expect(heard.join('\n')).toContain('The build is green');
        expect(daemon.notices.waiting(CHAT)).toEqual([]);
        expect(turnsOf(daemon, CHAT)).toHaveLength(1);
        expect(owed(daemon)).toEqual([]);
    });

    test('opens no turn in the fork for a message once messages took all they may this hour', async () => {
        const daemon = await boot();
        await limited(daemon);
        const { createdAt } = turnsOf(daemon, CHAT)[0]!;
        daemon.chats.get(CHAT)!.upsertItems(
            Array.from({ length: MAX_MESSAGE_TURNS }, (_, index) => ({
                ...turnsOf(daemon, CHAT)[0]!,
                id: `spent-${index}`,
                turnId: `spent-${index}`,
                limit: undefined,
                state: 'done' as const,
                origin: 'agent' as const,
                createdAt,
                messageFrom: [OTHER]
            }))
        );
        daemon.chats.get(CHAT)!.upsertItems([{ ...turnsOf(daemon, CHAT)[0]!, id: 'last', turnId: 'last' }]);
        const forkId = await continueWithMessage(daemon, 'start');
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();

        expect(turnsOf(daemon, forkId).at(-1)?.label).toBe('Continued on Personal');
        expect(daemon.notices.waiting(forkId)).toHaveLength(1);
        expect(daemon.notices.waiting(CHAT)).toEqual([]);
    });

    test('lets the original go again when the fork could not be made', async () => {
        const daemon = await boot();
        await limited(daemon);
        await daemon.setSwitches({ resumeAtReset: false });
        daemon.chats.get(CHAT)!.lapseResume();
        await daemon.worker.settled();
        const { core } = daemon.chatManager;
        core.copySidecars = async () => {
            await daemon.host.messages.notify({ projectId, targetId: CHAT, from: OTHER, fromTitle: 'Other', text: 'The build is green' });
            throw new Error('The disk is full');
        };

        expect(await daemon.request('chat.continueOn', { chatId: CHAT, account: 'claude_personal' })).toMatchObject({ ok: false });
        await daemon.until(() => turnsOf(daemon, CHAT).length === 2 && atRest(daemon, CHAT)());

        expect(turnsOf(daemon, CHAT).at(-1)?.label).toBe('Message from Other');
    });
});

describe('the tasks a chat gave when it goes on in a fork', () => {
    interface Child {
        childId: string;
        taskId: string;
    }

    async function lead(daemon: TestDaemon): Promise<void> {
        await daemon.chats.create({ chatId: CHAT, provider: 'claude', cwd: folder });
        await daemon.chats.send(CHAT, 'hello');
        await daemon.until(atRest(daemon, CHAT));
    }

    async function give(daemon: TestDaemon, from: string, title: string, extra: Record<string, unknown> = { terminal: true }): Promise<Child> {
        const [line] = await invokeTool(daemon, from, 'agent_start', { cli: 'claude', task: title, prompt: 'work', ...extra });
        const fields = line!.split('\t');

        return { childId: fields[0]!, taskId: fields[5]! };
    }

    async function limit(daemon: TestDaemon, chatId: string): Promise<void> {
        await daemon.chats.send(chatId, LIMIT);
        await daemon.until(() => infoOf(daemon, chatId).activeTurnId === null && turnsOf(daemon, chatId).at(-1)?.limit !== undefined);
        await daemon.until(() => daemon.outbox.list().some((entry) => entry.kind === 'resume-limit' && entry.target === chatId));
    }

    const report = (daemon: TestDaemon, child: Child, result: string) => invokeTool(daemon, child.childId, 'task_done', { result });
    const told = (daemon: TestDaemon, chatId: string, taskId: string): number =>
        turnsOf(daemon, chatId).filter((turn) => turn.taskIds?.includes(taskId) === true).length;
    const linksTo = (daemon: TestDaemon, chatId: string, toId: string): string[] =>
        itemsOf(daemon, chatId).flatMap((item) => (item.kind === 'note' && item.message?.from === toId ? [item.text] : []));

    test('gives the fork a result that comes in later, once, and leaves one line with a link in the original', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer');
        const depth = daemon.lineage.depthOf(child.childId);
        const ceiling = daemon.lineage.ceilingOf(child.childId);
        await limit(daemon, CHAT);
        const before = turnsOf(daemon, CHAT).length;
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));

        expect(daemon.tasks.get(child.taskId)).toMatchObject({ parentId: forkId, status: 'open' });
        expect(daemon.lineage.startedBy(child.childId)).toBe(forkId);
        expect([daemon.lineage.depthOf(child.childId), daemon.lineage.ceilingOf(child.childId)]).toEqual([depth, ceiling]);
        expect(linksTo(daemon, CHAT, forkId)).toHaveLength(1);
        expect(itemsOf(daemon, CHAT).find((item) => item.kind === 'subagent')).toMatchObject({ status: 'failed', stopped: true });
        expect(itemsOf(daemon, forkId).find((item) => item.kind === 'subagent')).toMatchObject({ status: 'running' });

        expect(await report(daemon, child, 'The lexer is done')).toEqual([`done\t${child.taskId}\t${forkId}`]);
        await daemon.until(() => told(daemon, forkId, child.taskId) === 1 && atRest(daemon, forkId)());
        await daemon.worker.settled();

        expect(heard.join('\n')).toContain(`task ${child.taskId}): done`);
        expect(turnsOf(daemon, CHAT)).toHaveLength(before);
        expect(linksTo(daemon, CHAT, forkId)).toHaveLength(1);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('takes along a result that waited, and one that comes in while the fork is made', async () => {
        const daemon = await boot();
        await lead(daemon);
        const early = await give(daemon, CHAT, 'Lexer');
        const during = await give(daemon, CHAT, 'Parser');
        await limit(daemon, CHAT);
        await report(daemon, early, 'The lexer is done');
        await daemon.worker.settled();
        const before = turnsOf(daemon, CHAT).length;
        const { core } = daemon.chatManager;
        const copySidecars = core.copySidecars.bind(core);
        core.copySidecars = async (...copied) => {
            await report(daemon, during, 'The parser is done');
            await copySidecars(...copied);
        };
        const forkId = await continueInFork(daemon);
        await daemon.until(() => told(daemon, forkId, early.taskId) === 1 && told(daemon, forkId, during.taskId) === 1 && atRest(daemon, forkId)());
        await daemon.worker.settled();

        expect(turnsOf(daemon, CHAT)).toHaveLength(before);
        expect(linksTo(daemon, CHAT, forkId)[0]).toContain('2 tasks');
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('tells the fork again what opened the turn the limit cut off, and nothing the original took in before', async () => {
        const daemon = await boot();
        await lead(daemon);
        const old = await give(daemon, CHAT, 'Lexer');
        await report(daemon, old, 'The lexer is done');
        await daemon.until(() => told(daemon, CHAT, old.taskId) === 1 && atRest(daemon, CHAT)());
        const cut = await give(daemon, CHAT, 'Parser');
        await report(daemon, cut, 'The parser is done');
        await daemon.until(() => told(daemon, CHAT, cut.taskId) === 1 && atRest(daemon, CHAT)());
        const session = daemon.chats.get(CHAT)!;
        session.upsertItems([{ ...turnsOf(daemon, CHAT).at(-1)!, state: 'error', limit: { kind: 'usage' } }]);
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();

        expect(turnsOf(daemon, forkId).at(-1)).toMatchObject({ label: 'Continued on Personal', taskIds: [cut.taskId] });
        expect(heard.join('\n')).toContain('These results opened that turn');
        expect(daemon.tasks.get(old.taskId)?.parentId).toBe(CHAT);
        expect(daemon.tasks.get(cut.taskId)?.parentId).toBe(forkId);
        expect(turnsOf(daemon, forkId).filter((turn) => turn.label?.startsWith('Continued'))).toHaveLength(1);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('lets only the fork go on with the agents, and closing the original ends none of them', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer', { prompt: 'ask: Which color?' });
        await daemon.until(() => daemon.chats.get(child.childId)?.info.status === 'needs-you');
        await limit(daemon, CHAT);
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        await ask(daemon, 'chat.kill', { chatId: CHAT });
        await daemon.worker.settled();

        expect(daemon.tasks.get(child.taskId)).toMatchObject({ status: 'open', parentId: forkId });
        expect(daemon.lineage.endedAt(child.childId)).toBeNull();

        const [request] = infoOf(daemon, child.childId).requests!;
        await ask(daemon, 'chat.answer', { chatId: child.childId, requestId: request!.requestId, answers: { 'Which color?': 'Blue' } });
        await daemon.until(() => told(daemon, forkId, child.taskId) === 1 && atRest(daemon, forkId)());
        const more = { id: child.childId, prompt: 'more' };
        expect((await invokeTool(daemon, CHAT, 'task_new', more))[0]).toStartWith('refused\tnot-yours');
        expect((await invokeTool(daemon, forkId, 'task_new', more))[0]).not.toStartWith('refused');
    });

    test('wakes the fork once for a whole team, of which one member was done before', async () => {
        const daemon = await boot();
        await lead(daemon);
        const roles = ['Lexer', 'Parser'].map((title) => ({ title, prompt: 'work', provider: 'claude', terminal: true }));
        const lines = await invokeTool(daemon, CHAT, 'agent_team', { label: 'Crew', task: true, roles: JSON.stringify(roles) });
        const [lexer, parser] = lines.slice(1, -1).map((line) => ({ childId: line.split('\t')[0]!, taskId: line.split('\t')[6]! }));
        await limit(daemon, CHAT);
        await report(daemon, lexer!, 'The lexer is done');
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();
        expect(told(daemon, forkId, lexer!.taskId)).toBe(0);

        await report(daemon, parser!, 'The parser is done');
        await daemon.until(() => told(daemon, forkId, parser!.taskId) === 1 && atRest(daemon, forkId)());
        await daemon.worker.settled();
        expect(turnsOf(daemon, forkId).at(-1)?.taskIds?.toSorted()).toEqual([lexer!.taskId, parser!.taskId].toSorted());
        expect([told(daemon, CHAT, lexer!.taskId), told(daemon, CHAT, parser!.taskId)]).toEqual([0, 0]);
    });

    test('stops the agent from the fork and refuses a stop from the original', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer');
        await limit(daemon, CHAT);
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        const toolUseId = (chatId: string): string => itemsOf(daemon, chatId).flatMap((item) => (item.kind === 'subagent' ? [item.toolUseId] : []))[0]!;
        await daemon.request('chat.stopSubagent', { chatId: CHAT, toolUseId: toolUseId(CHAT) });
        expect(daemon.tasks.get(child.taskId)?.status).toBe('open');

        await ask(daemon, 'chat.stopSubagent', { chatId: forkId, toolUseId: toolUseId(forkId) });
        await daemon.until(() => daemon.tasks.get(child.taskId)?.status !== 'open');
        await daemon.worker.settled();
        expect(told(daemon, CHAT, child.taskId)).toBe(0);
    });

    test('tells the fork what a child waits on, also when the original heard it already', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer', { prompt: 'ask: Which color?' });
        await daemon.until(() => daemon.chats.get(child.childId)?.info.status === 'needs-you');
        clock.advance(WAITING_GRACE_MS);
        await daemon.worker.settled();
        await daemon.until(() => itemsOf(daemon, CHAT).some((item) => item.kind === 'note' && item.text.includes('Lexer')));
        await limit(daemon, CHAT);
        const forkId = await continueInFork(daemon);
        await daemon.until(atRest(daemon, forkId));
        await daemon.worker.settled();

        expect(itemsOf(daemon, forkId).filter((item) => item.kind === 'note' && item.id.startsWith(WAITING_NOTE_PREFIX))).toHaveLength(1);
        expect(daemon.chats.get(child.childId)?.info.status).toBe('needs-you');
        expect(daemon.tasks.get(child.taskId)).toMatchObject({ status: 'open', parentId: forkId });
    });

    test('hands the same task on again when the fork goes on in another fork', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer');
        await limit(daemon, CHAT);
        const second = await continueInFork(daemon);
        await daemon.until(atRest(daemon, second));
        const session = daemon.chats.get(second)!;
        session.upsertItems([{ ...turnsOf(daemon, second).at(-1)!, state: 'error', limit: { kind: 'usage' } }]);
        const { chatId: third } = await ask<{ chatId: string }>(daemon, 'chat.continueOn', { chatId: second, account: 'claude_spare' });
        expect(third).not.toBe(second);
        await daemon.until(atRest(daemon, third));
        await report(daemon, child, 'The lexer is done');
        await daemon.until(() => told(daemon, third, child.taskId) === 1 && atRest(daemon, third)());
        await daemon.worker.settled();

        expect([told(daemon, CHAT, child.taskId), told(daemon, second, child.taskId)]).toEqual([0, 0]);
        expect(linksTo(daemon, second, third)).toHaveLength(1);
        expect(linksTo(daemon, CHAT, third)).toEqual([]);
    });

    test('finishes a hand-over a restart cut short', async () => {
        const first = await boot();
        await lead(first);
        const child = await give(first, CHAT, 'Lexer');
        await limit(first, CHAT);
        await report(first, child, 'The lexer is done');
        const { tasks } = first.bundles.stores;
        const handOn = tasks.handOn.bind(tasks);
        tasks.handOn = async (work) => {
            await handOn(work);
            throw new Error('The machine stopped');
        };
        await first.request('chat.continueOn', { chatId: CHAT, account: 'claude_personal' });
        const forkId = first.tasks.get(child.taskId)!.parentId;
        expect(forkId).not.toBe(CHAT);
        await first.until(() => first.chats.get(forkId)!.info.activeTurnId === null);
        await first.stop();
        running = [];

        const daemon = await boot();
        await daemon.until(() => daemon.tasks.get(child.taskId)?.wake === 'sent');
        await daemon.worker.settled();
        await daemon.chats.create({ chatId: CHAT });
        await daemon.chats.create({ chatId: forkId });
        await daemon.until(atRest(daemon, forkId));

        expect(told(daemon, forkId, child.taskId)).toBe(1);
        expect(told(daemon, CHAT, child.taskId)).toBe(0);
        expect(linksTo(daemon, CHAT, forkId)).toHaveLength(1);
        expect(daemon.bundles.stores.tasks.unsettled()).toEqual([]);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('stay with the original after an ordinary fork', async () => {
        const daemon = await boot();
        await lead(daemon);
        const child = await give(daemon, CHAT, 'Lexer');
        const { info } = await ask<{ info: ChatInfo }>(daemon, 'chat.fork', { chatId: CHAT, turnId: turnsOf(daemon, CHAT)[0]!.id, account: 'claude_personal' });
        await report(daemon, child, 'The lexer is done');
        await daemon.until(() => told(daemon, CHAT, child.taskId) === 1 && atRest(daemon, CHAT)());

        expect(daemon.tasks.get(child.taskId)?.parentId).toBe(CHAT);
        expect(linksTo(daemon, CHAT, info.chatId)).toEqual([]);
        expect(daemon.lineage.startedBy(child.childId)).toBe(CHAT);
    });
});
