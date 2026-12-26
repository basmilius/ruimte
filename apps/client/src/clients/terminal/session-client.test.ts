import { describe, expect, test } from 'bun:test';
import type { AgentInfo, EventMap, EventType, RequestMap, RequestType, SessionInfo } from '@ruimte/contracts';
import type { SessionSink } from '../../state/sessions';
import { TransportError, type Transport, type TransportStatus } from '../../transport-api/transport';
import { SessionClient } from './session-client';

type Call = { type: RequestType; payload: unknown };

class FakeTransport implements Transport {
    status: TransportStatus = 'open';
    readonly calls: Call[] = [];
    readonly existing = new Set<string>();
    readonly exited = new Map<string, number>();
    readonly agents = new Map<string, AgentInfo>();
    readonly held = new Map<string, string>();
    readonly accounts = new Map<string, string>();
    screen = 'screen';
    // While set, a list request waits for it, the way a second round trip does on a slow link.
    listHeld: Promise<void> | null = null;
    // Requests of these kinds wait on the wire until `answer` lets the oldest of them through, the way a slow machine keeps them.
    readonly gated = new Set<RequestType>();
    private readonly waiting: Array<{ type: RequestType; go: () => void }> = [];
    private readonly statusHandlers = new Set<(status: TransportStatus) => void>();
    private readonly eventHandlers = new Map<string, Set<(payload: unknown) => void>>();

    request<T extends RequestType>(type: T, payload: RequestMap[T]['payload']): Promise<RequestMap[T]['result']> {
        const reply = this.reply(type, payload);
        if (!this.gated.has(type)) {
            return reply;
        }
        return new Promise<void>((go) => this.waiting.push({ type, go })).then(() => reply);
    }

    answer(type: RequestType): void {
        const at = this.waiting.findIndex((entry) => entry.type === type);
        this.waiting.splice(at, 1)[0]?.go();
    }

    private reply<T extends RequestType>(type: T, payload: RequestMap[T]['payload']): Promise<RequestMap[T]['result']> {
        this.calls.push({ type, payload });
        if (this.status !== 'open') {
            return Promise.reject(new TransportError('not-connected', 'offline'));
        }
        const id = (payload as { sessionId?: string }).sessionId ?? '';
        switch (type) {
            case 'session.create':
                if (this.existing.has(id)) {
                    return Promise.reject(new TransportError('session-exists', 'exists'));
                }
                this.existing.add(id);
                return Promise.resolve({
                    sessionId: id,
                    cwd: '/',
                    pid: 1,
                    cols: 80,
                    rows: 24,
                    createdAt: 0,
                    attached: 0,
                    exited: false,
                    ...(this.agents.has(id) ? { agent: this.agents.get(id) } : {}),
                    ...(this.held.has(id) ? { heldCommand: this.held.get(id) } : {}),
                    ...(this.accounts.has(id) ? { account: this.accounts.get(id) } : {})
                } as RequestMap[T]['result']);
            case 'session.runHeld':
                this.held.delete(id);
                return Promise.resolve({} as RequestMap[T]['result']);
            case 'session.attach':
                return Promise.resolve({ screen: this.screen, cols: 80, rows: 24, exited: this.exited.has(id) } as RequestMap[T]['result']);
            case 'session.list':
                return (this.listHeld ?? Promise.resolve()).then(() => ({ sessions: this.sessions() }) as RequestMap[T]['result']);
            default:
                return Promise.resolve({} as RequestMap[T]['result']);
        }
    }

    sessions(): SessionInfo[] {
        const ids = new Set([...this.exited.keys(), ...this.agents.keys(), ...this.held.keys()]);
        return [...ids].map((sessionId) => ({
            sessionId,
            cwd: '/',
            pid: 1,
            cols: 80,
            rows: 24,
            createdAt: 0,
            attached: 0,
            exited: this.exited.has(sessionId),
            exitCode: this.exited.get(sessionId),
            agent: this.agents.get(sessionId) ?? null,
            ...(this.held.has(sessionId) ? { heldCommand: this.held.get(sessionId) } : {}),
            ...(this.accounts.has(sessionId) ? { account: this.accounts.get(sessionId) } : {})
        }));
    }

    on<E extends EventType>(event: E, handler: (payload: EventMap[E]) => void): () => void {
        let handlers = this.eventHandlers.get(event);
        if (!handlers) {
            handlers = new Set();
            this.eventHandlers.set(event, handlers);
        }
        handlers.add(handler as (payload: unknown) => void);
        return () => {
            handlers.delete(handler as (payload: unknown) => void);
        };
    }

    subscribeStatus(handler: (status: TransportStatus) => void): () => void {
        this.statusHandlers.add(handler);
        return () => {
            this.statusHandlers.delete(handler);
        };
    }

    emit<E extends EventType>(event: E, payload: EventMap[E]): void {
        for (const handler of this.eventHandlers.get(event) ?? []) {
            handler(payload);
        }
    }

    setStatus(status: TransportStatus): void {
        this.status = status;
        for (const handler of this.statusHandlers) {
            handler(status);
        }
    }

    of(type: RequestType): Call[] {
        return this.calls.filter((call) => call.type === type);
    }
}

class FakeSink implements SessionSink {
    readonly attached = new Map<string, boolean>();
    readonly exited = new Map<string, number | undefined>();
    readonly agents = new Map<string, AgentInfo | null>();
    readonly held = new Map<string, string | undefined>();
    readonly accounts = new Map<string, string | undefined>();
    readonly forgotten: string[] = [];

    setAttached(nodeId: string, attached: boolean): void {
        this.attached.set(nodeId, attached);
    }

    setExited(nodeId: string, exitCode: number | undefined): void {
        this.exited.set(nodeId, exitCode);
    }

    setAgent(nodeId: string, agent: AgentInfo | null): void {
        this.agents.set(nodeId, agent);
    }

    setHeldCommand(nodeId: string, command: string | undefined): void {
        this.held.set(nodeId, command);
    }

    setShell(): void {
        // What a drop reads; no test here types a path.
    }

    setAccount(nodeId: string, account: string | undefined): void {
        this.accounts.set(nodeId, account);
    }

    forget(nodeId: string): void {
        this.forgotten.push(nodeId);
    }
}

function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

function setup() {
    const transport = new FakeTransport();
    const sink = new FakeSink();
    const client = new SessionClient(transport, sink);
    return { transport, sink, client };
}

describe('SessionClient', () => {
    test('ensure treats session-exists as success', async () => {
        const { transport, client } = setup();
        transport.existing.add('a');
        await client.ensure('a', {}, { cols: 80, rows: 24 });
        expect(transport.of('session.create')).toHaveLength(1);
    });

    test('asks every fresh socket for the agents of its shells once, and nothing else', async () => {
        const { transport, sink } = setup();
        expect(transport.calls.map((call) => call.type)).toEqual(['session.list']);

        // A shell no node here shows, whose agent started while the socket was down.
        const agent: AgentInfo = { kind: 'claude', agentSessionId: 'abc', transcriptPath: null, status: 'running', live: true, updatedAt: 1 };
        transport.agents.set('elsewhere', agent);
        transport.setStatus('closed');
        transport.setStatus('open');
        expect(transport.calls.map((call) => call.type)).toEqual(['session.list', 'session.list']);
        await flush();
        expect(sink.agents.get('elsewhere')).toEqual(agent);
    });

    test('a command the daemon holds is shown until a person runs it here or another client does', async () => {
        const { transport, sink, client } = setup();
        transport.held.set('a', 'bun dev');
        transport.held.set('b', 'bun test');
        await client.open('a', { command: 'bun dev' }, { cols: 80, rows: 24 });
        await client.open('b', { command: 'bun test' }, { cols: 80, rows: 24 });
        expect(sink.held.get('a')).toBe('bun dev');

        await client.runHeld('a');
        expect(transport.of('session.runHeld').map((call) => call.payload)).toEqual([{ sessionId: 'a' }]);
        expect(sink.held.get('a')).toBeUndefined();

        // Said yes to on another client: the list that follows no longer holds it.
        transport.held.delete('b');
        transport.emit('session.list-changed', {});
        await flush();
        expect(sink.held.get('b')).toBeUndefined();
    });

    test('keeps the account the daemon started the CLI under, which the node may not name', async () => {
        const { transport, sink, client } = setup();
        transport.accounts.set('a', 'claude_work');
        await client.open('a', { agent: { kind: 'claude' } }, { cols: 80, rows: 24 });
        await client.open('b', { agent: { kind: 'claude' } }, { cols: 80, rows: 24 });
        expect(sink.accounts.get('a')).toBe('claude_work');
        expect(sink.accounts.get('b')).toBeUndefined();
    });

    test('open creates, attaches and reports the screen', async () => {
        const { transport, sink, client } = setup();
        const result = await client.open('a', { cwd: '/tmp', command: 'ls' }, { cols: 100, rows: 30 });
        expect(result?.screen).toBe('screen');
        expect(transport.of('session.create')[0]?.payload).toEqual({ sessionId: 'a', cwd: '/tmp', command: 'ls', cols: 100, rows: 30 });
        expect(transport.of('session.attach')[0]?.payload).toEqual({ sessionId: 'a', cols: 100, rows: 30 });
        expect(sink.attached.get('a')).toBe(true);
    });

    test('a node resized while its create is on the wire attaches at its new grid', async () => {
        const { transport, client } = setup();
        transport.gated.add('session.create');
        const opened = client.open('a', {}, { cols: 100, rows: 40 });
        client.resize('a', 100, 36);
        transport.answer('session.create');
        await opened;
        expect(transport.of('session.attach')[0]?.payload).toEqual({ sessionId: 'a', cols: 100, rows: 36 });
    });

    test('a node whose host has no room yet follows the shell it comes back to until its first fit', async () => {
        const { transport, client } = setup();
        transport.existing.add('a');

        await client.open('a', {}, null);
        expect(transport.of('session.attach').map((call) => call.payload)).toEqual([{ sessionId: 'a', follow: true }]);
        expect(transport.of('session.resize')).toHaveLength(0);

        client.resize('a', 59, 47);
        expect(transport.of('session.resize').map((call) => call.payload)).toEqual([{ sessionId: 'a', cols: 59, rows: 47 }]);
    });

    test('a node with no grid of its own starts its shell at the default one, and claims its fit after a reconnect', async () => {
        const { transport, client } = setup();
        await client.open('a', {}, null);
        expect(transport.of('session.create')[0]?.payload).toEqual({ sessionId: 'a', cols: 80, rows: 24 });

        transport.setStatus('closed');
        transport.setStatus('open');
        await flush();
        expect(transport.of('session.attach').map((call) => call.payload)).toEqual([
            { sessionId: 'a', follow: true },
            { sessionId: 'a', follow: true }
        ]);

        client.resize('a', 59, 47);
        transport.setStatus('closed');
        transport.setStatus('open');
        await flush();
        expect(transport.of('session.attach').at(-1)?.payload).toEqual({ sessionId: 'a', cols: 59, rows: 47 });
    });

    test('a followed session is attached to and never created, also after a reconnect', async () => {
        const { transport, client } = setup();
        const result = await client.open('launch', { follow: true }, { cols: 80, rows: 24 });
        expect(result?.screen).toBe('screen');
        transport.setStatus('closed');
        transport.setStatus('open');
        await flush();
        expect(transport.of('session.create')).toEqual([]);
        expect(transport.of('session.attach')).toHaveLength(2);
    });

    test('output and exit events reach only the handlers of their node, until they unsubscribe', () => {
        const { transport, sink, client } = setup();
        const seenA: string[] = [];
        const seenB: string[] = [];
        const exits: number[] = [];
        const off = client.onOutput('a', (data) => seenA.push(data));
        client.onOutput('b', (data) => seenB.push(data));
        client.onExit('a', (code) => exits.push(code));

        transport.emit('session.output', { sessionId: 'a', data: 'hello' });
        transport.emit('session.exit', { sessionId: 'a', exitCode: 3 });
        transport.emit('session.exit', { sessionId: 'b', exitCode: 1 });

        expect(seenA).toEqual(['hello']);
        expect(seenB).toEqual([]);
        expect(exits).toEqual([3]);
        expect(sink.exited.get('a')).toBe(3);

        off();
        transport.emit('session.output', { sessionId: 'a', data: 'x' });
        expect(seenA).toEqual(['hello']);
    });

    test('a reconnect re-attaches every mounted session and hands out the new screen', async () => {
        const { transport, sink, client } = setup();
        const screens: string[] = [];
        client.onScreen('a', (result) => screens.push(result.screen));
        await client.open('a', { cwd: '/x', agent: { kind: 'claude' } }, { cols: 80, rows: 24 });
        await client.open('b', {}, { cols: 80, rows: 24 });
        await client.detach('b');
        client.resize('a', 120, 40);

        transport.setStatus('closed');
        expect(sink.attached.get('a')).toBe(false);

        transport.calls.length = 0;
        transport.screen = 'after';
        transport.setStatus('open');
        await flush();

        // The agent rides along, a daemon that came back must start the CLI this node is, not a bare shell.
        expect(transport.of('session.create').map((c) => c.payload)).toEqual([
            { sessionId: 'a', cwd: '/x', command: undefined, agent: { kind: 'claude' }, cols: 120, rows: 40 }
        ]);
        expect(transport.of('session.attach').map((c) => c.payload)).toEqual([{ sessionId: 'a', cols: 120, rows: 40 }]);
        expect(screens).toEqual(['after']);
        expect(sink.attached.get('a')).toBe(true);
    });

    test('the screen comes back before output the daemon streamed while the list was still on the wire', async () => {
        const { transport, sink, client } = setup();
        let releaseList = (): void => undefined;
        transport.listHeld = new Promise((resolve) => {
            releaseList = resolve;
        });
        transport.exited.set('a', 2);
        const order: string[] = [];
        client.onOutput('a', (data) => order.push(`output ${data}`));

        const opening = client.open('a', {}, { cols: 80, rows: 24 }).then((result) => order.push(`screen ${result?.screen}`));
        await flush();
        transport.emit('session.output', { sessionId: 'a', data: 'after the screen' });
        releaseList();
        await opening;
        await flush();

        expect(order).toEqual(['screen screen', 'output after the screen']);
        expect(sink.exited.get('a')).toBe(2);
    });

    test('a reconnect asks for the session list once for the whole pass', async () => {
        const { transport, client } = setup();
        const screens: string[] = [];
        for (const nodeId of ['a', 'b', 'c', 'd', 'e']) {
            client.onScreen(nodeId, (result) => screens.push(`${nodeId} ${result.screen}`));
            await client.open(nodeId, {}, { cols: 80, rows: 24 });
        }

        transport.setStatus('closed');
        transport.calls.length = 0;
        transport.setStatus('open');
        await flush();

        expect(transport.of('session.attach')).toHaveLength(5);
        expect(transport.of('session.list')).toHaveLength(1);
        expect(screens.sort()).toEqual(['a screen', 'b screen', 'c screen', 'd screen', 'e screen']);
    });

    test('a daemon that restarted resumes and holds for every terminal, also one created after the first list', async () => {
        const { transport, sink, client } = setup();
        const nodes = ['a', 'b', 'c', 'd', 'e', 'f'];
        for (const nodeId of nodes) {
            await client.open(nodeId, {}, { cols: 80, rows: 24 });
        }

        transport.setStatus('closed');
        transport.existing.clear();
        transport.calls.length = 0;
        for (const nodeId of nodes.slice(0, 5)) {
            transport.agents.set(nodeId, { kind: 'claude', agentSessionId: nodeId, transcriptPath: null, status: 'idle', live: false, updatedAt: 1 });
        }
        transport.held.set('f', 'bun dev');
        // The list only has the sessions made since the restart.
        const known = transport.sessions.bind(transport);
        transport.sessions = () => known().filter((session) => transport.existing.has(session.sessionId));
        transport.setStatus('open');
        await flush();

        expect(transport.of('agent.resume').map((c) => (c.payload as { sessionId: string }).sessionId)).toEqual(nodes.slice(0, 5));
        expect(sink.agents.get('e')?.agentSessionId).toBe('e');
        expect(sink.held.get('f')).toBe('bun dev');
    });

    test('a node opened while offline attaches once the transport opens', async () => {
        const { transport, client } = setup();
        transport.setStatus('closed');
        const screens: string[] = [];
        client.onScreen('a', (result) => screens.push(result.screen));

        const result = await client.open('a', {}, { cols: 80, rows: 24 });
        expect(result).toBeNull();
        expect(client.isMounted('a')).toBe(true);

        transport.setStatus('open');
        await flush();
        expect(screens).toEqual(['screen']);
    });

    test('letting go of the machine detaches what was mounted and leaves the shells running', async () => {
        const { transport, client } = setup();
        await client.open('a', { cwd: '/x' }, { cols: 80, rows: 24 });
        transport.calls.length = 0;

        client.dispose();
        await flush();

        expect(transport.of('session.detach').map((call) => call.payload)).toEqual([{ sessionId: 'a' }]);
        expect(transport.of('session.kill')).toHaveLength(0);
        expect(client.isMounted('a')).toBe(false);
    });

    test('a detached node is not brought back by a reconnect', async () => {
        const { transport, client } = setup();
        await client.open('a', {}, { cols: 80, rows: 24 });
        await client.detach('a');
        expect(transport.of('session.detach')).toHaveLength(1);

        transport.setStatus('closed');
        transport.calls.length = 0;
        transport.setStatus('open');
        await flush();
        expect(transport.calls.map((call) => call.type)).toEqual(['session.list']);
    });

    test('a node that leaves while its create is on the wire stays gone, also after a reconnect', async () => {
        const { transport, client } = setup();
        transport.gated.add('session.create');
        const opened = client.open('a', { agent: { kind: 'claude' } }, { cols: 80, rows: 24 });
        await client.detach('a');
        transport.answer('session.create');
        expect(await opened).toBeNull();
        await flush();
        expect(client.isMounted('a')).toBe(false);
        expect(transport.of('session.attach')).toHaveLength(0);

        transport.setStatus('closed');
        transport.calls.length = 0;
        transport.setStatus('open');
        await flush();
        expect(transport.of('session.create')).toHaveLength(0);
    });

    test('a node that leaves while its attach is on the wire is detached once that lands', async () => {
        const { transport, sink, client } = setup();
        transport.gated.add('session.attach');
        const opened = client.open('a', {}, { cols: 80, rows: 24 });
        await flush();
        await client.detach('a');
        expect(transport.of('session.detach')).toHaveLength(0);

        transport.answer('session.attach');
        await opened;
        await flush();
        expect(transport.of('session.detach')).toHaveLength(1);
        expect(client.isMounted('a')).toBe(false);
        expect(sink.attached.get('a')).toBe(false);
    });

    test('a node that leaves and comes back while its attach is on the wire stays attached', async () => {
        const { transport, sink, client } = setup();
        transport.gated.add('session.attach');
        void client.open('a', {}, { cols: 80, rows: 24 });
        await flush();
        await client.detach('a');
        const again = client.open('a', {}, { cols: 80, rows: 24 });
        await flush();

        transport.answer('session.attach');
        transport.answer('session.attach');
        await again;
        await flush();
        expect(transport.of('session.detach')).toHaveLength(0);
        expect(client.isMounted('a')).toBe(true);
        expect(sink.attached.get('a')).toBe(true);
    });

    test('kill forgets the session and its state', async () => {
        const { transport, sink, client } = setup();
        await client.open('a', {}, { cols: 80, rows: 24 });
        await client.kill('a');
        expect(client.isMounted('a')).toBe(false);
        expect(sink.forgotten).toEqual(['a']);
        expect(transport.of('session.kill')).toHaveLength(1);
    });

    test('a status event and the list entry both feed the agent of a node', async () => {
        const { transport, sink, client } = setup();
        const agent: AgentInfo = { kind: 'claude', agentSessionId: 'abc', transcriptPath: null, status: 'running', live: true, updatedAt: 1 };
        transport.existing.add('a');
        transport.agents.set('a', agent);
        await client.open('a', {}, { cols: 80, rows: 24 });
        await flush();
        expect(sink.agents.get('a')).toEqual(agent);
        expect(transport.of('agent.resume')).toHaveLength(0);

        transport.emit('session.status', { sessionId: 'a', agent: { ...agent, status: 'needs-you' } });
        expect(sink.agents.get('a')?.status).toBe('needs-you');
        transport.emit('session.status', { sessionId: 'a', agent: null });
        expect(sink.agents.get('a')).toBeNull();
    });

    test('an agent the daemon remembers but no longer runs is resumed once', async () => {
        const { transport, client } = setup();
        transport.agents.set('a', { kind: 'claude', agentSessionId: 'abc', transcriptPath: null, status: 'idle', live: false, updatedAt: 1 });
        await client.open('a', {}, { cols: 80, rows: 24 });
        await flush();
        expect(transport.of('agent.resume').map((c) => c.payload)).toEqual([{ sessionId: 'a' }]);

        transport.setStatus('closed');
        transport.setStatus('open');
        await flush();
        expect(transport.of('agent.resume')).toHaveLength(1);
    });

    test('open rethrows errors that are not about the connection', async () => {
        const { transport, client } = setup();
        transport.request = () => Promise.reject(new TransportError('spawn-failed', 'no shell'));
        await expect(client.open('a', {}, { cols: 80, rows: 24 })).rejects.toMatchObject({ code: 'spawn-failed' });
    });
});

describe('temporary preview follows', () => {
    test('follows without create, resize or input and releases only the last holder', async () => {
        const { client, transport, sink } = setup();
        transport.calls.length = 0;
        const first = await client.retain('node');
        const second = await client.retain('node');
        expect(transport.calls).toEqual([{ type: 'session.attach', payload: { sessionId: 'node', follow: true } }]);
        first();
        first();
        expect(sink.attached.get('node')).toBe(true);
        second();
        expect(transport.calls.at(-1)).toEqual({ type: 'session.detach', payload: { sessionId: 'node' } });
        expect(sink.attached.get('node')).toBe(false);
    });
    test('a view leaving keeps a retained session attached, and remount owns its attachment after release', async () => {
        const { client, transport, sink } = setup();
        await client.open('node', {}, { cols: 80, rows: 24 });
        const release = await client.retain('node');
        transport.calls.length = 0;
        await client.detach('node');
        expect(transport.calls).toEqual([]);
        expect(sink.attached.get('node')).toBe(true);
        await client.open('node', {}, { cols: 80, rows: 24 });
        transport.calls.length = 0;
        release();
        expect(transport.calls).toEqual([]);
        await client.detach('node');
        expect(transport.calls).toEqual([{ type: 'session.detach', payload: { sessionId: 'node' } }]);
    });
    test('late attach answers and disposal cannot leave a retained attachment behind', async () => {
        const { client, transport, sink } = setup();
        transport.gated.add('session.attach');
        const pending = client.retain('node');
        client.dispose();
        transport.answer('session.attach');
        await expect(pending).rejects.toMatchObject({ code: 'disconnected' });
        expect(sink.attached.get('node')).toBe(false);
        expect(transport.calls.filter((call) => call.type === 'session.detach')).toEqual([{ type: 'session.detach', payload: { sessionId: 'node' } }]);
    });
    test('an unmount while its ordinary attach is pending does not detach a new preview hold', async () => {
        const { client, transport } = setup();
        transport.gated.add('session.attach');
        const opened = client.open('node', {}, { cols: 80, rows: 24 });
        await flush();
        await client.detach('node');
        const retained = client.retain('node');
        transport.answer('session.attach');
        await opened;
        transport.answer('session.attach');
        const release = await retained;
        expect(transport.calls.filter((call) => call.type === 'session.detach')).toEqual([]);
        release();
        expect(transport.calls.filter((call) => call.type === 'session.detach')).toHaveLength(1);
    });
});
