import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_MESSAGE_TURNS } from '@adecore/agents/coordination';
import { fakeClaude, ManualClock, testAccounts, type FakeCli } from '@adecore/agents/testing';
import type { ChatInfo } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, itemsOf, releasedProject, stopAll, turnsOf, type TestDaemon } from '../testing/test-daemon.ts';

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
let running: TestDaemon[];
/* What the CLI under the other account read. */
let heard: string[];

beforeEach(async () => {
    ({ root, home, folder, store, projectId } = await releasedProject('ruimte-continue-on-', CONTENT));
    personal = join(root, 'claude_personal');
    running = [];
    heard = [];
});

afterEach(() => stopAll(running, store, root));

/* The other account has not hit its limit, so its CLI reads past the line that says so in the conversation it is handed. */
const claudeCli: FakeCli = (io) => {
    const program = fakeClaude(io);

    return {
        onLine: (line) => {
            const spare = io.env.CLAUDE_CONFIG_DIR === personal;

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
            codex_work: { kind: 'codex', label: 'Work', home: '~/.codex', shadowHome: join(root, 'codex_work') }
        },
        folders: new Set([personal, join(home, '.codex'), join(root, 'codex_work')])
    });
    const daemon = await bootTestDaemon({
        home,
        store,
        clock: new ManualClock(),
        installed: ['claude', 'codex'],
        accounts,
        env,
        claudeCli,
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
        const now = Date.now();
        daemon.chats
            .get(CHAT)!
            .upsertItems(
                Array.from({ length: MAX_MESSAGE_TURNS }, (_, index) => ({
                    ...turnsOf(daemon, CHAT)[0]!,
                    id: `spent-${index}`,
                    turnId: `spent-${index}`,
                    limit: undefined,
                    state: 'done' as const,
                    origin: 'agent' as const,
                    createdAt: now,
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
