import { afterEach, describe, expect, test } from 'bun:test';
import { serverActions } from '../actions/server-actions-test-helpers.ts';
import type { AgentHost } from '../agent-calls/host.ts';
import { catalog } from '../mcp/catalog-test-helpers.ts';
import { externalCallerOf, handleExternalMcpRequest } from '../mcp/external-route.ts';
import { ConsentBook } from './consent-book.ts';
import { CredentialStore } from './credential-store.ts';
import { FailureLimiter } from './external-gate.ts';
import { externalHandler, ExternalListener } from './external-listener.ts';

const closers: Array<() => void> = [];

afterEach(() => {
    closers.splice(0).forEach((close) => close());
});

interface Running {
    port: number;
    credentials: CredentialStore;
}

function start(host: Partial<AgentHost> = {}): Running {
    let counter = 0;
    const random = (bytes: number): string => `${'r'.repeat(bytes)}${(counter += 1)}`;
    const credentials = new CredentialStore({ now: Date.now, random });
    let listener!: ExternalListener;
    const handler = externalHandler({
        credentials,
        consent: new ConsentBook({ now: Date.now, random, pick: (limit) => counter++ % limit, changed: () => undefined }),
        limiter: new FailureLimiter(Date.now),
        serve: (request, credential, client) =>
            handleExternalMcpRequest(request, externalCallerOf(credential, client), { host: host as AgentHost, actions: serverActions, tools: catalog() }),
        fetchMetadata: () => Promise.reject(new Error('no clients in this test')),
        port: () => listener.port
    });

    listener = new ExternalListener(handler, 0);
    closers.push(() => listener.stop());

    return { port: listener.start(), credentials };
}

describe('the listener', () => {
    test('listens on loopback only, and stops answering when it is closed', async () => {
        const listener = new ExternalListener(async () => new Response('ok'), 0);
        const port = listener.start();

        expect(listener['server']?.hostname).toBe('127.0.0.1');
        expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe('ok');
        expect(listener.start()).toBe(port);

        listener.stop();

        await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toBeDefined();
        expect(listener.port).toBeNull();
    });

    test('lets a call that lost its connection run to its end, so an agent it started keeps working', async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let finished = false;
        let entered!: () => void;
        const reached = new Promise<void>((resolve) => {
            entered = resolve;
        });
        const { port, credentials } = start({
            reach: {
                enabled: () => false,
                open: async () => {
                    entered();
                    await gate;
                    finished = true;

                    return [];
                },
                recent: async () => []
            } as unknown as AgentHost['reach']
        });
        const { secret } = await credentials.createBearer({ label: 'Bot' });
        const controller = new AbortController();
        const pending = fetch(`http://127.0.0.1:${port}/mcp`, {
            method: 'POST',
            headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', authorization: `Bearer ${secret}` },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'project_list', arguments: {} } }),
            signal: controller.signal
        });

        await reached;
        controller.abort();
        await expect(pending).rejects.toBeDefined();
        release();

        // The work was never tied to the connection: nothing canceled it, and nothing ended on the way.
        for (let waited = 0; !finished && waited < 200; waited++) {
            await Bun.sleep(5);
        }

        expect(finished).toBe(true);
    });
});
