import { afterEach, describe, expect, jest, test } from 'bun:test';
import { rm } from 'node:fs/promises';
import { fakeClaude, ManualClock, type FakeCli } from '@adecore/agents/testing';
import { LEAN_CHATS_FEATURE, TOLERANT_WIRE_FEATURE } from '@ruimte/contracts';
import type { ProjectStore } from '../projects/project-store.ts';
import { bootTestDaemon, releasedProject, turnsOf, type TestDaemon } from '../testing/test-daemon.ts';
import type { ClientChannel } from '../wire.ts';
import { leadProject, sayAndSettle } from './lead-chat-test-helpers.ts';

/*
 * What a client is sent for a fixed chat turn, in JSON bytes and frames, each about a quarter above what the turn took
 * when the number was set. A failure means a client now receives much more for the same work. If that is on purpose,
 * run this file with `RUIMTE_PRINT_WIRE=1`, which prints what each part takes, and set the numbers here from that.
 */
const BUDGET = {
    liveTurn: { bytes: 36_000, frames: 31 },
    reattach: { bytes: 4_300, frames: 2 }
};

const FIRST_PROMPT = 'byte budget: work';
const SECOND_PROMPT = 'byte budget: wrap up';
const CHUNKS = 40;
const CHUNK = 'The lexer reads one token at a time and keeps its place. ';
const SUMMARY = 'Both files agree now. ';

/* Claude Code playing the two turns of this file: the plain fake otherwise, so its handshake and init stay its own. */
const scriptedClaude: FakeCli = (io) => {
    const program = fakeClaude(io);
    let messages = 0;

    const stream = (sessionId: string, chunk: string, chunks: number): void => {
        const id = `msg_budget_${++messages}`;
        const event = (body: unknown) => io.out({ type: 'stream_event', event: body, session_id: sessionId });

        event({ type: 'message_start', message: { id, model: 'fake-model' } });
        event({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });

        for (let i = 0; i < chunks; i++) {
            event({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } });
        }

        io.out({
            type: 'assistant',
            uuid: `${id}-text`,
            message: { id, model: 'fake-model', role: 'assistant', content: [{ type: 'text', text: chunk.repeat(chunks) }] },
            session_id: sessionId
        });
        event({ type: 'message_stop' });
    };

    const callTool = (sessionId: string, name: string, input: Record<string, unknown>, result: string): void => {
        const id = `toolu_budget_${++messages}`;

        io.out({
            type: 'assistant',
            message: { id: `msg_${id}`, model: 'fake-model', role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
            session_id: sessionId
        });
        io.out({
            type: 'user',
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: result, is_error: false }] },
            session_id: sessionId
        });
    };

    const finish = (sessionId: string): void => {
        io.out({ type: 'result', subtype: 'success', is_error: false, num_turns: 1, total_cost_usd: 0.01, session_id: sessionId });
    };

    return {
        onLine: (line) => {
            const frame = JSON.parse(line) as { type: string; session_id?: string; message?: { content: Array<{ text?: string }> } };
            const text = frame.type === 'user' ? frame.message?.content[0]?.text : undefined;
            const sessionId = frame.session_id ?? 'fake-budget';

            if (text?.endsWith(FIRST_PROMPT)) {
                stream(sessionId, CHUNK, CHUNKS);
                callTool(sessionId, 'Read', { file_path: 'src/lexer.ts' }, 'export function lex() {}\n'.repeat(200));
                callTool(sessionId, 'Bash', { command: 'bun test', description: 'Run the tests' }, 'ok lexer reads a token\n'.repeat(1000));
                callTool(sessionId, 'Edit', { file_path: 'src/lexer.ts', old_string: 'lex()', new_string: 'lex(source: string)' }, 'edited');
                stream(sessionId, CHUNK, CHUNKS);
                finish(sessionId);
            } else if (text?.endsWith(SECOND_PROMPT)) {
                stream(sessionId, SUMMARY, 4);
                finish(sessionId);
            } else {
                program.onLine(line);
            }
        }
    };
};

/* A client of the daemon over a channel that only keeps what it was sent. */
function connect(daemon: TestDaemon) {
    const frames: string[] = [];
    const waiting = new Map<string, (result: unknown) => void>();
    let requests = 0;
    let close = (): void => undefined;

    const channel: ClientChannel = {
        send: (data) => {
            const frame = String(data);
            const reply = JSON.parse(frame) as { id?: string; ok?: boolean; result?: unknown };

            frames.push(frame);

            if (reply.id !== undefined) {
                expect(reply).toMatchObject({ ok: true });
                waiting.get(reply.id)?.(reply.result);
            }

            return Buffer.byteLength(frame);
        },
        bufferedAmount: () => 0,
        close: () => close(),
        onClose: (listener) => {
            close = listener;
        },
        onDrain: () => undefined
    };
    const connection = daemon.bundles.clients.open(channel, { reachability: 'loopback', sessionId: null });

    return {
        frames,
        request: <T>(type: string, payload: unknown): Promise<T> => {
            const id = String(++requests);

            return new Promise((resolve) => {
                waiting.set(id, resolve as (result: unknown) => void);
                connection.receive(JSON.stringify({ id, type, payload }));
            });
        },
        disconnect: () => channel.close(1000, '')
    };
}

/* Runs one turn with the clock of timers held, so how deltas are grouped into frames does not hang on how fast this machine is. */
async function playTurn(daemon: TestDaemon, text: string): Promise<void> {
    jest.useFakeTimers();

    try {
        await sayAndSettle(daemon, 'chat-lead', text);
    } finally {
        jest.useRealTimers();
    }
}

function expectWithin(part: keyof typeof BUDGET, frames: readonly string[]): void {
    const budget = BUDGET[part];
    const bytes = frames.reduce((total, frame) => total + Buffer.byteLength(frame), 0);

    if (process.env.RUIMTE_PRINT_WIRE) {
        console.log(`${part}: ${bytes} bytes in ${frames.length} frames`);
    }

    const raise = `If this is on purpose, raise BUDGET.${part} in apps/server/src/chat/wire-budget.test.ts.`;
    expect(bytes, `${part} sent ${bytes} bytes, over its budget of ${budget.bytes}. ${raise}`).toBeLessThanOrEqual(budget.bytes);
    expect(frames.length, `${part} sent ${frames.length} frames, over its budget of ${budget.frames}. ${raise}`).toBeLessThanOrEqual(budget.frames);
}

describe('what a chat turn sends a client', () => {
    let root: string;
    let store: ProjectStore;
    let daemon: TestDaemon;

    afterEach(async () => {
        await daemon.stop();
        store.closeAll();
        await rm(root, { recursive: true, force: true });
    });

    test('stays within its byte and frame budget, live and on a reattach', async () => {
        const project = await releasedProject('ruimte-wire-budget-', leadProject());
        ({ root, store } = project);
        daemon = await bootTestDaemon({ home: project.home, store, clock: new ManualClock(), claudeCli: scriptedClaude });

        const client = connect(daemon);
        await client.request('endpoint.info', { client: 'desktop', clientFeatures: [TOLERANT_WIRE_FEATURE, LEAN_CHATS_FEATURE] });
        await client.request('chat.attach', { chatId: 'chat-lead', create: { provider: 'claude', cwd: project.folder } });
        const attached = client.frames.length;

        await playTurn(daemon, FIRST_PROMPT);
        const live = client.frames.slice(attached);
        const { seq } = await client.request<{ seq: number }>('chat.attach', { chatId: 'chat-lead' });
        client.disconnect();

        await playTurn(daemon, SECOND_PROMPT);
        const returning = connect(daemon);
        await returning.request('chat.attach', { chatId: 'chat-lead', since: seq });

        // A turn that never ran would be well within any budget.
        expect(turnsOf(daemon, 'chat-lead')).toHaveLength(2);
        expect(live.join('')).toContain('ok lexer reads a token');
        expect(returning.frames.join('')).toContain(SUMMARY.repeat(4));
        expectWithin('liveTurn', live);
        expectWithin('reattach', returning.frames);
    });
});
