import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { ChatStore } from '@adecore/agents/chat';
import { ManualClock } from '@adecore/agents/testing';
import type { ChatInfo, ChatItem, ProjectContent } from '@ruimte/contracts';
import { RESUME_PROMPT } from '../chat/chat-manager.ts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent } from '../testing/canvas-content.ts';
import { bootTestDaemon, releasedProject, stopAll, type TestDaemon } from '../testing/test-daemon.ts';

const CANVAS = canvasContent([{ id: 'chat-child', kind: 'chat', title: 'Child', x: 0, y: 0, w: 560, h: 640, provider: 'claude' }]);

/* Beside the canvas a chat that is a view of its own rather than a node, which the index places the same way. */
const CONTENT: ProjectContent = {
    ...CANVAS,
    views: [...CANVAS.views, { kind: 'chat', id: 'chat-view', name: 'Chat', node: { provider: 'claude' } }]
};

let root: string;
let home: string;
let folder: string;
let projects: ProjectStore;
let clock: ManualClock;
let running: TestDaemon[];

beforeEach(async () => {
    ({ root, home, folder, store: projects } = await releasedProject('ruimte-resume-run-', CONTENT));
    clock = new ManualClock();
    running = [];
});

afterEach(() => stopAll(running, projects, root));

async function boot(): Promise<TestDaemon> {
    const daemon = await bootTestDaemon({ home, store: projects, clock });
    running.push(daemon);
    return daemon;
}

function isConfirmed(turn: ChatItem | undefined): boolean {
    return turn?.kind === 'turn' && turn.deliveryPending !== true;
}

/* The first daemon. The child is in the middle of a turn when it goes down. */
async function interruptChild(chatId = 'chat-child'): Promise<{ turnId: string; agentSessionId: string }> {
    const daemon = await boot();
    await daemon.chats.create({ chatId, cwd: folder, provider: 'claude' });
    await daemon.chats.send(chatId, 'slow');
    const session = daemon.chats.get(chatId)!;
    // A prompt the CLI did not confirm yet would be sent again instead of resumed.
    await daemon.until(() => session.info.activeTurnId !== null && isConfirmed(session.thread.get(session.info.activeTurnId)));
    const turnId = session.info.activeTurnId!;
    const agentSessionId = session.info.agentSessionId!;
    running.splice(running.indexOf(daemon), 1);
    await daemon.stop();
    return { turnId, agentSessionId };
}

function turnOf(daemon: TestDaemon, turnId: string, chatId = 'chat-child'): ChatItem | undefined {
    return daemon.chats.get(chatId)?.thread.get(turnId);
}

async function untilTurnDone(daemon: TestDaemon, turnId: string, chatId = 'chat-child'): Promise<void> {
    await daemon.until(() => (turnOf(daemon, turnId, chatId) as { state?: string } | undefined)?.state === 'done');
}

describe('resume-run', () => {
    test('a child the daemon stopped in the middle of a turn goes on with --resume under the same turn, as its second attempt', async () => {
        const { turnId, agentSessionId } = await interruptChild();

        const daemon = await boot();
        await daemon.recovered('chat-child');
        await untilTurnDone(daemon, turnId);
        await daemon.worker.settled();

        const session = daemon.chats.get('chat-child')!;
        expect(turnOf(daemon, turnId)).toMatchObject({ state: 'done', attempt: 2 });
        expect(session.info).toMatchObject({ status: 'idle', activeTurnId: null, agentSessionId });
        const argv = daemon.claude.started[0]!.argv;
        expect(argv).toContain(`--resume=${agentSessionId}`);
        const items = session.thread.list();
        // No message of a person was made up. The prompt only went to the CLI, and the thread says why the turn went on.
        expect(items.filter((item) => item.kind === 'user').map((item) => (item.kind === 'user' ? item.text : ''))).toEqual(['slow']);
        expect(items.filter((item) => item.kind === 'turn')).toHaveLength(1);
        expect(items.find((item) => item.kind === 'note')).toMatchObject({ turnId, level: 'info', text: 'Resumed after the machine restarted' });
        expect(items.some((item) => item.kind === 'assistant' && item.turnId === turnId && item.text === `echo: ${RESUME_PROMPT}`)).toBe(true);
        expect(daemon.outbox.list()).toEqual([]);

        // Run again (a restart between the work and the removal of its entry), it starts nothing.
        await daemon.chats.resumeRun('chat-child', turnId, 2);
        expect(daemon.claude.started).toHaveLength(1);
    });

    test('a chat that is a view of its own goes on after a restart like a chat on a canvas', async () => {
        const { turnId, agentSessionId } = await interruptChild('chat-view');

        const daemon = await boot();
        await daemon.recovered('chat-view');
        await untilTurnDone(daemon, turnId, 'chat-view');
        await daemon.worker.settled();

        expect(turnOf(daemon, turnId, 'chat-view')).toMatchObject({ state: 'done', attempt: 2 });
        expect(daemon.chats.get('chat-view')?.info).toMatchObject({ status: 'idle', activeTurnId: null, agentSessionId });
        const argv = daemon.claude.started[0]!.argv;
        expect(argv).toContain(`--resume=${agentSessionId}`);
        expect(daemon.outbox.list()).toEqual([]);
    });

    test('a turn of a chat no project holds ends aborted with a note that says so', async () => {
        const info: ChatInfo = {
            chatId: 'chat-elsewhere',
            provider: 'claude',
            cwd: folder,
            agentSessionId: 'session-1',
            model: null,
            selection: { model: 'claude-sonnet-5', options: {} },
            runtimeMode: 'full-access',
            status: 'running',
            running: true,
            activeTurnId: 'turn-1',
            slashCommands: [],
            usage: { contextTokens: 0, contextWindow: null, costUsd: 0, turns: 0 },
            createdAt: 1
        };
        const turn: ChatItem = { id: 'turn-1', kind: 'turn', createdAt: 1, turnId: 'turn-1', state: 'running', origin: 'user', endedAt: null, costUsd: 0 };
        await new ChatStore(home).write('chat-elsewhere', info, [turn]);

        const daemon = await boot();
        await daemon.recovered('chat-elsewhere');

        const session = daemon.chats.get('chat-elsewhere')!;
        expect(session.thread.get('turn-1')).toMatchObject({ state: 'aborted' });
        expect(session.thread.list().find((item) => item.kind === 'note')).toMatchObject({
            level: 'warning',
            text: 'This turn could not be resumed after the machine restarted: no project holds this chat any more'
        });
        expect(daemon.outbox.list()).toEqual([]);
        expect(daemon.claude.started).toHaveLength(0);
    });
});
