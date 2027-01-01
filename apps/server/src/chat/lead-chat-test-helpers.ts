import { expect } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { claudeProjectSlug } from '@adecore/agents/chat';
import type { FakeCli } from '@adecore/agents/testing';
import type { ChatForkPayload, ChatForkResult, ChatTurnItem, ProjectContent } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { canvasContent, chatNode } from '../testing/canvas-content.ts';
import type { TestDaemon } from '../testing/test-daemon.ts';
import { BRIEF_TITLE } from './chat-manager.ts';
import { turnsOf } from './chat-test-helpers.ts';

/* A canvas with one Claude chat, `chat-lead`, which the fork tests copy and summarize. */
export function leadProject(): ProjectContent {
    return canvasContent([chatNode('chat-lead', 'Lexer', 0)]);
}

/* The same chat with a terminal beside it, for the tools that only an AI chat may call. */
export function leadAndShellProject(): ProjectContent {
    return canvasContent([
        { id: 'chat-lead', kind: 'chat', title: 'Lead', x: 0, y: 0, w: 560, h: 640, provider: 'claude' },
        { id: 'term-lead', kind: 'terminal', title: 'Shell', x: 0, y: 700, w: 560, h: 360 }
    ]);
}

/* `chat-lead` in the middle of a turn, as it is while it calls the tools. */
export async function leadWorking(daemon: TestDaemon, folder: string): Promise<void> {
    await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
    await daemon.chats.send('chat-lead', 'slow');
    await daemon.until(() => daemon.chats.get('chat-lead')?.info.agentSessionId !== null);
}

/* Sends and waits until the chat ran exactly one more turn to its end, and `ready` accepts that turn. */
export async function sayAndSettle(daemon: TestDaemon, chatId: string, text: string, ready: (turn: ChatTurnItem) => boolean = () => true): Promise<void> {
    const before = turnsOf(daemon.chats.get(chatId)?.thread.list() ?? []).length;
    await daemon.chats.send(chatId, text);
    await daemon.until(() => {
        const chat = daemon.chats.get(chatId);
        const turns = turnsOf(chat?.thread.list() ?? []);
        return chat !== undefined && chat.info.activeTurnId === null && turns.length === before + 1 && ready(turns.at(-1)!);
    });
}

/* `chat-lead` with a finished turn behind it, idle and stored, so a wake finds it after a restart too. */
export async function leadIdle(daemon: TestDaemon, folder: string): Promise<void> {
    await daemon.chats.create({ chatId: 'chat-lead', provider: 'claude', cwd: folder });
    await sayAndSettle(daemon, 'chat-lead', 'plan the work', (turn) => turn.state === 'done');
}

/* The transcript Claude Code would have written for these turns, of `chat-lead` unless `chatId` names another chat. */
export async function writeTranscript(
    daemon: TestDaemon,
    folder: string,
    turns: readonly ChatTurnItem[],
    options: { chatId?: string; lastPrompt?: boolean; projectsDir?: string } = {}
): Promise<string> {
    const sessionId = daemon.chats.get(options.chatId ?? 'chat-lead')!.info.agentSessionId!;
    const lines = turns.flatMap((turn, index) => [
        { type: 'user', uuid: `prompt-${index}`, isSidechain: false, sessionId, message: { role: 'user', content: `turn ${index}` } },
        { type: 'assistant', uuid: turn.native!.lastUuid, isSidechain: false, sessionId, message: { content: [{ type: 'text', text: 'echo' }] } },
        ...(options.lastPrompt ? [{ type: 'last-prompt', sessionId, lastPrompt: `turn ${index}` }] : [])
    ]);
    const dir = join(options.projectsDir ?? daemon.chats.claudeProjectsDir, claudeProjectSlug(folder));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${sessionId}.jsonl`), lines.map((entry) => JSON.stringify(entry)).join('\n'));
    return sessionId;
}

/* Forks `chat-lead` as a client asks for it, and fails the test when the daemon refuses. */
export async function forkLead(daemon: TestDaemon, payload: Omit<ChatForkPayload, 'chatId'>): Promise<ChatForkResult> {
    const answer = await daemon.request('chat.fork', { chatId: 'chat-lead', ...payload });
    expect(answer).toMatchObject({ ok: true });
    return (answer as { result: ChatForkResult }).result;
}

/* What a person does when they delete nodes from the canvas: they and the lines to them go. */
export async function removeNodes(store: ProjectStore, projectId: string, ids: Iterable<string>): Promise<void> {
    const gone = new Set(ids);
    await store.mutate(projectId, (current) => ({
        content: {
            ...current,
            views: current.views.map((view) => (view.kind === 'canvas' ? { ...view, nodes: view.nodes.filter((node) => !gone.has(node.id)), edges: [] } : view))
        },
        result: null
    }));
}

/* The fake reads its scenario from the start of a message, where a chat child hears its task's brief, so the brief goes behind it. */
export function briefBehind(cli: FakeCli): FakeCli {
    return (io) => {
        const program = cli(io);
        return {
            onLine: (line) => {
                const frame = JSON.parse(line) as { type?: string; message?: { content?: Array<{ text?: unknown }> } };
                const first = frame.type === 'user' ? frame.message?.content?.[0] : undefined;
                if (typeof first?.text !== 'string' || !first.text.startsWith(`${BRIEF_TITLE}\n`)) {
                    program.onLine(line);
                    return;
                }
                const end = first.text.indexOf('\n\n');
                first.text = `${first.text.slice(end + 2)}\n\n${first.text.slice(0, end)}`;
                program.onLine(JSON.stringify(frame));
            }
        };
    };
}
