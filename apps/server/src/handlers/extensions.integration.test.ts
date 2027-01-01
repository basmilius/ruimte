import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChatProvider } from '@adecore/agents/providers';
import { ManualClock } from '@adecore/agents/testing';
import type { ServerFrame } from '@ruimte/contracts';
import type { Dispatcher } from '../dispatcher.ts';
import type { ExtensionHost } from '../extensions/extension-host.ts';
import type { ProviderRegistry } from '../providers/registry.ts';
import type { ClientConnection } from '../wire.ts';
import { extensionsArea, type ExtensionHandlerDeps } from './extensions.ts';

type Handler = (payload: unknown, client: unknown) => Promise<unknown>;

interface Client extends ClientConnection {
    chunks: string[];
}

function clientOf(id: string): Client {
    const chunks: string[] = [];

    return {
        id,
        chunks,
        send: (frame: ServerFrame) => {
            const event = frame as { type: string; event?: string; payload?: { text?: string } };

            if (event.type === 'event' && event.event === 'extension.agentChunk') {
                chunks.push(event.payload?.text ?? '');
            }
        }
    };
}

interface Runs {
    clock: ManualClock;
    stream(client: Client, runId?: string): Promise<unknown>;
    run(client: Client, runId?: string): Promise<unknown>;
    stop(client: Client, runId?: string): Promise<unknown>;
    closed(client: Client): void;
}

function handlersFor(script: string, overrides: Partial<ChatProvider> = {}): Runs {
    const clock = new ManualClock();
    const handlers = new Map<string, Handler>();
    const provider = { kind: 'claude', name: 'Probe', command: ['sh'], oneShotArgs: () => ['-c', script], ...overrides } as unknown as ChatProvider;
    const dispatcher = { register: (type: string, handler: Handler) => void handlers.set(type, handler) } as unknown as Dispatcher;
    const deps = {
        providers: { oneShotProvider: async () => provider } as unknown as ProviderRegistry,
        folderOf: () => tmpdir(),
        clock
    } as unknown as ExtensionHandlerDeps;

    const area = extensionsArea({
        host: { calls: { requirePermission: async () => undefined } } as unknown as ExtensionHost,
        ...deps,
        readChat: async () => ({ text: '', seq: 0, whole: true }),
        chatDocument: async () => null
    });

    area.handlers?.(dispatcher);

    const ask =
        (type: string) =>
        (client: Client, runId = 'run-1'): Promise<unknown> =>
            (handlers.get(type) as Handler)({ runId, prompt: 'Hi', projectId: 'project-1' }, client);

    return {
        clock,
        stream: ask('extension.agentStream'),
        run: ask('extension.agentRun'),
        closed: (client) => void area.closed?.(client.id, { reachability: 'loopback', sessionId: null }),
        stop: (client, runId = 'run-1') => (handlers.get('extension.agentStop') as Handler)({ runId }, client)
    };
}

async function until(condition: () => boolean): Promise<void> {
    while (!condition()) {
        await new Promise((resolve) => setImmediate(resolve));
    }
}

describe('extension.agentStream', () => {
    test('fails with what the CLI said when it exits with a code', async () => {
        const run = handlersFor('printf partial; echo "Not signed in" >&2; exit 1');
        const client = clientOf('client-a');

        await expect(run.stream(client)).rejects.toMatchObject({ code: 'failed', message: 'Probe did not answer: Not signed in' });
        expect(client.chunks.join('')).toBe('partial');
    });

    test('answers once the CLI exits cleanly', async () => {
        const run = handlersFor('printf answered');
        const client = clientOf('client-a');

        expect(await run.stream(client)).toEqual({});
        expect(client.chunks.join('')).toBe('answered');
    });

    test.each(['stream', 'run'] as const)('fails a %s whose CLI a signal ended that nobody asked for', async (kind) => {
        const run = handlersFor('printf partial; kill -KILL $$');

        await expect(run[kind](clientOf('client-a'))).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('Probe did not answer') });
    });

    test('ends without an error for a stop, whatever code the CLI leaves with', async () => {
        const run = handlersFor("trap 'exit 3' TERM; printf started; while :; do read never < /dev/null; done");
        const client = clientOf('client-a');
        const running = run.stream(client);

        await until(() => client.chunks.length > 0);
        await run.stop(client);

        expect(await running).toEqual({});
    });

    test.each([
        ['stream', 'a stop'],
        ['stream', 'its deadline'],
        ['run', 'a stop'],
        ['run', 'its deadline']
    ] as const)('forces a %s to end that ignores %s', async (kind, why) => {
        const folder = mkdtempSync(join(tmpdir(), 'ruimte-agent-deaf-'));
        const pidFile = join(folder, 'pid');
        // What it ignores, the process it becomes ignores too.
        const run = handlersFor(`trap '' TERM; echo $$ > '${pidFile}.new'; mv '${pidFile}.new' '${pidFile}'; exec tail -f /dev/null`);
        const client = clientOf('client-a');
        const running = run[kind](client).then(
            () => 'ended',
            (e: { code?: string }) => e.code
        );

        try {
            await until(() => existsSync(pidFile));

            if (why === 'a stop') {
                await run.stop(client);
            } else {
                run.clock.advance(180_000);
            }

            run.clock.advance(5_000);

            expect(await running).toBe(why === 'its deadline' ? 'timeout' : kind === 'stream' ? 'ended' : 'failed');
        } finally {
            // One nothing forced to end would outlive the suite.
            spawnSync('kill', ['-KILL', readFileSync(pidFile, 'utf8').trim()]);
            rmSync(folder, { recursive: true, force: true });
        }
    });

    test('runs the CLI under its default account, as a prompt that is not streamed does', async () => {
        const run = handlersFor('printf "$PROBE_HOME"', {
            home: { env: 'PROBE_HOME', fallback: '.probe', loginEnv: [], apart: { defaultFolder: '/accounts/probe', variables: () => ({}) } }
        } as never);
        const client = clientOf('client-a');

        await run.stream(client);

        expect(client.chunks.join('')).toBe('/accounts/probe');
    });

    test('ends with the client that started it', async () => {
        const run = handlersFor('printf started; exec tail -f /dev/null');
        const owner = clientOf('client-a');
        const running = run.stream(owner);

        await until(() => owner.chunks.length > 0);
        run.closed(clientOf('client-b'));
        run.closed(owner);

        expect(await running).toEqual({});
    });

    test('streams only to the client that started it, which alone stops it, and refuses a second run under its id', async () => {
        const folder = mkdtempSync(join(tmpdir(), 'ruimte-agent-stream-'));
        const gate = join(folder, 'gate');

        // The CLI prints its second piece only once the test opens the gate, after the other client's stop. It does not
        // wait on the gate after that: a write that has not closed it yet would end the wait, and the CLI with it.
        spawnSync('mkfifo', [gate]);

        try {
            const run = handlersFor(`printf started; read go < '${gate}'; printf " more"; exec tail -f /dev/null`);
            const owner = clientOf('client-a');
            const other = clientOf('client-b');
            const running = run.stream(owner);
            let settled = false;

            void running.then(
                () => (settled = true),
                () => (settled = true)
            );
            await until(() => owner.chunks.length > 0);

            await expect(run.stream(owner)).rejects.toMatchObject({ code: 'refused' });
            await run.stop(other);
            // Opening the gate waits for the CLI to read it, which one the other client's stop ended never does.
            await Promise.race([writeFile(gate, 'go\n'), running.catch(() => undefined)]);
            await until(() => owner.chunks.join('').includes('more') || settled);

            expect(settled).toBe(false);
            expect(other.chunks).toEqual([]);

            await run.stop(owner);

            expect(await running).toEqual({});
            expect(owner.chunks.join('')).toBe('started more');
        } finally {
            // A reader of our own lets a gate write go that no CLI is left to read, so a failing run never hangs the suite.
            closeSync(openSync(gate, constants.O_RDONLY | constants.O_NONBLOCK));
            rmSync(folder, { recursive: true, force: true });
        }
    });
});
