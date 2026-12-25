import { beforeEach, describe, expect, test } from 'bun:test';
import {
    AgentTimeoutError,
    ChatError,
    ResumeFailedError,
    type BackendCalls,
    type BackendEvent,
    type BackendHost,
    type BackendLaunch,
    type ChatBackend
} from '@adecore/agents/chat';
import type { ChatListener } from './connection.ts';
import { HostChats } from './host-chats.ts';
import { HostedBackend, hostedLaunch, type ChatHost } from './hosted-backend.ts';

/* The CLI, with what it was told and a way to speak. */
class Cli {
    readonly told: unknown[][] = [];
    readonly installed: () => string | null;
    readonly calls: BackendCalls;
    readonly host: BackendHost;
    failure: Error | null = null;
    running = false;
    ended = false;

    constructor(installed: () => string | null, calls: BackendCalls, host: BackendHost) {
        this.installed = installed;
        this.calls = calls;
        this.host = host;
    }
}

function backendOf(cli: Cli): ChatBackend {
    const told =
        (method: string) =>
        (...args: unknown[]): void =>
            void cli.told.push([method, ...args]);

    return {
        acknowledgesTurns: true,
        get running() {
            return cli.running;
        },
        get pid() {
            return cli.running ? 42 : null;
        },
        start: async () => {
            if (cli.failure !== null) {
                throw cli.failure;
            }

            cli.running = true;
        },
        sendTurn: told('sendTurn'),
        steerTurn: async (input) => {
            told('steerTurn')(input);

            return true;
        },
        compact: told('compact'),
        interrupt: told('interrupt'),
        respondApproval: (...args) => {
            told('respondApproval')(...args);

            return true;
        },
        respondQuestion: () => true,
        stopSubagents: (threadIds) => threadIds ?? ['thread'],
        stop: told('stop'),
        dispose: async () => {
            cli.running = false;
            cli.ended = true;
        }
    };
}

/* A host and the daemon on it, with every message through JSON as the socket would send it. */
class Machine {
    readonly clis: Cli[] = [];
    readonly chats = new HostChats(
        (_launch, installed, calls, host) => {
            const cli = new Cli(installed, calls, host);
            cli.failure = this.failure;
            this.clis.push(cli);

            return backendOf(cli);
        },
        () => undefined
    );
    failure: Error | null = null;

    daemon(): ChatHost & { gone(): void } {
        const listeners = new Map<string, ChatListener>();
        this.chats.connect((message) => {
            const sent = JSON.parse(JSON.stringify(message)) as typeof message;
            queueMicrotask(() => listeners.get(sent.key)?.receive(sent));
        });

        return {
            open: true,
            retired: false,
            outlives: true,
            send: (request) => {
                const sent = JSON.parse(JSON.stringify(request)) as Parameters<HostChats['receive']>[0];
                queueMicrotask(() => this.chats.receive(sent));
            },
            listen: (key, listener) => {
                listeners.set(key, listener);

                return () => listeners.delete(key);
            },
            gone: () => {
                this.chats.disconnect();

                for (const listener of listeners.values()) {
                    listener.closed();
                }
            }
        };
    }
}

const LAUNCH: BackendLaunch = {
    command: ['claude'],
    cwd: '/',
    env: {},
    selection: { model: 'm', options: {} },
    modelName: 'M',
    runtimeMode: 'full-access',
    resume: null,
    generation: 1,
    instructions: null,
    resumeNote: null
};

const APPROVAL: BackendEvent = {
    type: 'approval.requested',
    requestId: 'ask',
    ref: null,
    toolName: 'Bash',
    input: {},
    description: null,
    canAllowAlways: false
};

let machine: Machine;
let heard: BackendEvent[];
let here: Cli;

const host: BackendHost = { onEvent: (event) => void heard.push(event) };

function options(calls: BackendCalls = {}) {
    return { key: 'k1', note: { chatId: 'chat', kind: 'claude' as const, token: 'token' }, calls, host, version: () => '2.0.0' };
}

function make(connection: ChatHost | null, calls: BackendCalls = {}): HostedBackend {
    here = new Cli(() => null, calls, host);

    return HostedBackend.make(options(calls), {
        launch: hostedLaunch('claude', '1.0.0', { ...LAUNCH, ...calls }),
        connect: async () => connection,
        inDaemon: backendOf(here)
    });
}

/* Every message that is on its way arrives. */
async function arrived(): Promise<void> {
    await new Promise<void>((resolve) => setImmediate(resolve));
}

beforeEach(() => {
    machine = new Machine();
    heard = [];
});

describe('a backend in the process host', () => {
    test('takes what the chat says and says what the CLI does', async () => {
        const backend = make(machine.daemon());
        await backend.start();
        expect([backend.running, backend.pid, backend.acknowledgesTurns]).toEqual([true, 42, true]);
        expect(backend.goal).toBeUndefined();

        backend.interrupt();
        expect(await backend.steerTurn!({ text: 'more', preamble: null, attachments: [], mentions: [], skills: [] })).toBe(true);
        expect(machine.clis[0]!.told.map(([method, ...args]) => [method, args.length])).toEqual([
            ['interrupt', 0],
            ['steerTurn', 1]
        ]);
        expect(machine.clis[0]!.installed()).toBe('2.0.0');

        expect(await backend.stopSubagents!()).toEqual(['thread']);

        machine.clis[0]!.host.onEvent(APPROVAL);
        await arrived();
        expect(heard).toEqual([APPROVAL]);
        expect(backend.respondApproval('ask', 'allow')).toBe(true);
        expect(backend.respondApproval('ask', 'allow')).toBe(false);
        await arrived();
        expect(machine.clis[0]!.told.at(-1)).toEqual(['respondApproval', 'ask', 'allow']);
    });

    test('a start that fails says why in the error a chat acts on', async () => {
        machine.failure = new AgentTimeoutError('too slow');
        await expect(make(machine.daemon()).start()).rejects.toBeInstanceOf(AgentTimeoutError);
        await arrived();
        expect(machine.clis[0]!.ended).toBe(true);

        machine.failure = new ChatError('chat-unsupported', 'no');
        await expect(make(machine.daemon()).start()).rejects.toMatchObject({ code: 'chat-unsupported', message: 'no' });

        machine.failure = new ResumeFailedError(new AgentTimeoutError('silent'));
        const refused: unknown = await make(machine.daemon())
            .start()
            .catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(ResumeFailedError);
        expect((refused as ResumeFailedError).cause).toBeInstanceOf(AgentTimeoutError);
    });

    test('the CLI asks the daemon what only it knows', async () => {
        const saved = { id: 'image' } as never;
        const backend = make(machine.daemon(), { owesWake: () => true, saveGeneratedImage: async () => saved });
        await backend.start();
        const { calls } = machine.clis[0]!;
        expect(await calls.owesWake!()).toBe(true);
        expect(await calls.saveGeneratedImage!('ref', {} as never)).toEqual(saved);
    });

    test('runs inside the daemon where no host starts, and then goes with it', async () => {
        const backend = make(null);
        await backend.start();
        backend.interrupt();
        expect(here.told).toEqual([['interrupt', undefined]]);
        expect(backend.running).toBe(true);
        expect(backend.handOver).toBeUndefined();
    });

    test('a host that goes away is an exit of the CLI', async () => {
        const daemon = machine.daemon();
        const backend = make(daemon);
        await backend.start();
        daemon.gone();
        expect(heard).toEqual([{ type: 'exit', exitCode: null }]);
        expect(backend.running).toBe(false);
        expect(machine.clis[0]!.ended).toBe(true);
    });
});

describe('a backend the next daemon takes up', () => {
    test('says what nobody heard, keeps its requests and asks again what stayed open', async () => {
        const first = machine.daemon();
        const backend = make(first, { owesWake: () => new Promise<boolean>(() => undefined) });
        await backend.start();
        const cli = machine.clis[0]!;
        cli.host.onEvent({ type: 'text.delta', ref: 'r', text: 'heard' });
        cli.host.onEvent(APPROVAL);
        await arrived();
        const owed = cli.calls.owesWake!();
        await arrived();

        expect(backend.handOver!({ turn: 1 })).toBe(true);
        cli.host.onEvent({ type: 'text.delta', ref: 'r', text: ' on its way' });
        await arrived();
        machine.chats.disconnect();
        cli.host.onEvent({ type: 'text.delta', ref: 'r', text: ' and missed' });
        await arrived();
        expect(heard.splice(0)).toEqual([{ type: 'text.delta', ref: 'r', text: 'heard' }, APPROVAL]);
        expect(cli.ended).toBe(false);

        const [held] = machine.chats.held();
        expect(held).toMatchObject({ key: 'k1', left: { chatId: 'chat', token: 'token', state: { turn: 1 } }, requests: ['ask'], running: true });
        const next = HostedBackend.adopt(options({ owesWake: () => true }), machine.daemon(), held!);
        expect(heard).toEqual([]);
        await arrived();
        expect(heard).toEqual([
            { type: 'text.delta', ref: 'r', text: ' on its way' },
            { type: 'text.delta', ref: 'r', text: ' and missed' }
        ]);
        expect(await owed).toBe(true);
        expect([next.running, next.pid, next.steerTurn !== undefined, next.goal]).toEqual([true, 42, true, undefined]);
        expect(next.respondApproval('ask', 'deny')).toBe(true);
    });

    test('ends when the daemon went without a word about it', async () => {
        await make(machine.daemon()).start();
        machine.chats.disconnect();
        expect(machine.clis[0]!.ended).toBe(true);
        expect(machine.chats.held()).toEqual([]);
    });
});
