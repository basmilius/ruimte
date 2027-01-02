import type { ApprovalDecision, BackendCalls, BackendChange, BackendHost, BackendLaunch, ChatBackend, TurnInput } from '@adecore/agents/chat';
import type { AgentKind } from '@ruimte/contracts';
import { receivedError, sentError, type ChatMessage, type ChatMethod, type HeldChat, type HostedLaunch } from './chat-protocol.ts';
import type { ChatListener } from './connection.ts';
import type { HostRequest } from './protocol.ts';
import { WaitingRequests } from './waiting-requests.ts';

// The host keeps what a daemon has not confirmed; this often is enough to keep that short.
const CONFIRM_EVERY = 64;

const GONE = 'The process that runs the agent ended';

/* What a backend needs of the connection to its host. */
export interface ChatHost {
    readonly open: boolean;
    readonly retired: boolean;
    readonly outlives: boolean;
    send(request: HostRequest): void;
    listen(key: string, listener: ChatListener): () => void;
}

/* What the daemon leaves with a chat, for the next one to know it by. */
export interface ChatNote {
    chatId: string;
    kind: AgentKind;
    /* The bearer token its CLI calls the daemon with. */
    token: string | null;
    state: unknown;
}

export interface HostedBackendOptions {
    key: string;
    note: Omit<ChatNote, 'state'>;
    calls: BackendCalls;
    host: BackendHost;
    /* The version of the CLI on this machine now. */
    version(): string | null;
}

/* How a new backend starts: on which host, and what runs in its place where there is none. */
export interface NewBackend {
    launch: HostedLaunch;
    connect(): Promise<ChatHost | null>;
    /* The same backend inside the daemon. It starts nothing until told, and says which calls this CLI takes. */
    inDaemon: ChatBackend;
}

/* The daemon's end of a backend that runs in a process host. */
export class HostedBackend implements ChatBackend {
    readonly acknowledgesTurns: boolean;
    steerTurn?: ChatBackend['steerTurn'];
    goal?: ChatBackend['goal'];
    stopTask?: ChatBackend['stopTask'];
    stopSubagents?: ChatBackend['stopSubagents'];
    backgroundOutput?: ChatBackend['backgroundOutput'];
    reconfigure?: ChatBackend['reconfigure'];
    outdated?: ChatBackend['outdated'];
    declineRequest?: ChatBackend['declineRequest'];
    dismissRequest?: ChatBackend['dismissRequest'];
    setTitle?: ChatBackend['setTitle'];
    listSkills?: ChatBackend['listSkills'];
    listThreadItems?: ChatBackend['listThreadItems'];
    handOver?: ChatBackend['handOver'];
    private readonly options: HostedBackendOptions;
    private readonly fresh: NewBackend | null;
    private readonly answers = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
    private waiting = new WaitingRequests();
    private connection: ChatHost | null = null;
    private stopListening: (() => void) | null = null;
    /* Set once no host would take it. */
    private local: ChatBackend | null = null;
    private state: { running: boolean; pid: number | null } = { running: false, pid: null };
    private nextCall = 1;
    private heard = 0;
    private confirmed = 0;
    /* Stopped, exited or left to the next daemon: nothing it says counts any more. */
    private done = false;

    private constructor(options: HostedBackendOptions, fresh: NewBackend | null, methods: ReadonlySet<string>, acknowledgesTurns: boolean) {
        this.options = options;
        this.fresh = fresh;
        this.acknowledgesTurns = acknowledgesTurns;
        this.offer(methods);
    }

    static make(options: HostedBackendOptions, fresh: NewBackend): HostedBackend {
        const { inDaemon } = fresh;

        return new HostedBackend(options, fresh, new Set(methodsOf(inDaemon)), inDaemon.acknowledgesTurns === true);
    }

    static adopt(options: HostedBackendOptions, connection: ChatHost, held: HeldChat): HostedBackend {
        const backend = new HostedBackend(options, null, new Set(held.methods), held.acknowledgesTurns);
        backend.waiting = new WaitingRequests(held.requests);
        backend.state = { running: held.running, pid: held.pid };
        backend.settleOn(connection);
        connection.send({ type: 'chat.take', key: held.key });

        return backend;
    }

    get running(): boolean {
        return this.local?.running ?? this.state.running;
    }

    get pid(): number | null {
        return this.local === null ? this.state.pid : this.local.pid;
    }

    async start(): Promise<void> {
        if (this.connection === null && this.local === null && this.fresh !== null) {
            const connection = await this.fresh.connect();

            if (this.done) {
                throw new Error('The agent was stopped before it started');
            }

            if (connection === null) {
                this.local = this.fresh.inDaemon;
            } else {
                this.settleOn(connection);
                connection.send({ type: 'chat.make', key: this.options.key, launch: this.fresh.launch });
            }
        }

        try {
            await this.ask('start');
        } catch (e) {
            this.finish();

            throw e;
        }
    }

    sendTurn(input: TurnInput): void {
        this.tell('sendTurn', input);
    }

    compact(): void {
        this.tell('compact');
    }

    interrupt(stop?: Parameters<ChatBackend['interrupt']>[0]): void {
        this.tell('interrupt', stop);
    }

    respondApproval(requestId: string, decision: ApprovalDecision, message?: string): boolean {
        return this.settle('respondApproval', requestId, decision, message);
    }

    respondQuestion(requestId: string, answers: Record<string, string>): boolean {
        return this.settle('respondQuestion', requestId, answers);
    }

    stop(): void {
        if (this.connection === null && this.local === null) {
            this.done = true;

            return;
        }

        this.tell('stop');
    }

    async dispose(): Promise<void> {
        if (this.local !== null) {
            return this.local.dispose();
        }

        if (this.connection === null || this.done) {
            this.done = true;

            return;
        }

        await this.ask('dispose').catch(() => undefined);
        this.finish();
    }

    private settleOn(connection: ChatHost): void {
        this.connection = connection;
        this.stopListening = connection.listen(this.options.key, {
            receive: (message) => this.receive(message),
            closed: () => this.lost()
        });

        // What runs there keeps running the code of an older build, so a chat at rest moves over with its next turn.
        this.outdated = () => connection.retired;

        if (connection.outlives) {
            this.handOver = (state) => this.leave(connection, state);
        }
    }

    private leave(connection: ChatHost, state: unknown): boolean {
        if (this.done || !connection.open || !this.state.running) {
            return false;
        }

        connection.send({ type: 'chat.leave', key: this.options.key, seq: this.heard, left: { ...this.options.note, state } satisfies ChatNote });
        this.done = true;
        this.stopListening?.();

        return true;
    }

    private receive(message: ChatMessage): void {
        if (this.done) {
            return;
        }

        switch (message.type) {
            case 'chat.state':
                this.state = { running: message.running, pid: message.pid };
                break;
            case 'chat.answer': {
                const answer = this.answers.get(message.call);
                this.answers.delete(message.call);

                if (message.error === undefined) {
                    answer?.resolve(message.value);
                } else {
                    answer?.reject(receivedError(message.error));
                }

                break;
            }
            case 'chat.ask':
                void this.answer(message);
                break;
            case 'chat.event':
                this.heard = message.seq;
                this.waiting.heard(message.event);
                this.options.host.onEvent(message.event);

                if (message.event.type === 'exit') {
                    this.finish();
                } else if (this.heard - this.confirmed >= CONFIRM_EVERY) {
                    this.confirmed = this.heard;
                    this.connection?.send({ type: 'chat.heard', key: this.options.key, seq: this.heard });
                }

                break;
        }
    }

    private async answer({ ask, method, args }: Extract<ChatMessage, { type: 'chat.ask' }>): Promise<void> {
        const { key, calls } = this.options;

        try {
            const call = calls[method] as ((...values: unknown[]) => unknown) | undefined;
            const value = await call?.(...args);

            // Left meanwhile: the next daemon is asked again.
            if (!this.done) {
                this.connection?.send({ type: 'chat.told', key, ask, value });
            }
        } catch (e) {
            this.connection?.send({ type: 'chat.told', key, ask, error: sentError(e) });
        }
    }

    /* The host went away and took the CLI along. */
    private lost(): void {
        if (this.done) {
            return;
        }

        this.finish();
        this.options.host.onEvent({ type: 'exit', exitCode: null });
    }

    private finish(): void {
        if (this.done) {
            return;
        }

        this.done = true;
        this.state = { running: false, pid: null };
        this.stopListening?.();
        this.connection?.send({ type: 'chat.drop', key: this.options.key });

        for (const { reject } of this.answers.values()) {
            reject(new Error(GONE));
        }

        this.answers.clear();
    }

    private tell(method: ChatMethod, ...args: unknown[]): void {
        if (this.local !== null) {
            this.callLocal(this.local, method, args);

            return;
        }

        void this.ask(method, ...args).catch((e: unknown) => {
            if (!this.done && method === 'sendTurn') {
                this.options.host.onEvent({ type: 'failed', message: sentError(e).message, processAlive: this.running });
            }
        });
    }

    private async ask(method: ChatMethod, ...args: unknown[]): Promise<unknown> {
        if (this.local !== null) {
            return this.callLocal(this.local, method, args);
        }

        const { connection } = this;

        if (connection === null || !connection.open || this.done) {
            throw new Error(GONE);
        }

        // An absent argument would arrive as null.
        const given = args.slice(0, args.findLastIndex((arg) => arg !== undefined) + 1);
        const call = this.nextCall++;

        return new Promise((resolve, reject) => {
            this.answers.set(call, { resolve, reject });
            connection.send({ type: 'chat.call', key: this.options.key, call, method, args: given, version: this.options.version() });
        });
    }

    /* A call that answers whether the request still waited. */
    private settle(method: ChatMethod, requestId: string, ...args: unknown[]): boolean {
        if (this.local !== null) {
            return this.callLocal(this.local, method, [requestId, ...args]) === true;
        }

        if (!this.waiting.settle(requestId)) {
            return false;
        }

        this.tell(method, requestId, ...args);

        return true;
    }

    private callLocal(backend: ChatBackend, method: ChatMethod, args: unknown[]): unknown {
        return (backend[method] as (...values: unknown[]) => unknown).apply(backend, args);
    }

    /* Only what this CLI takes, since a chat goes by whether a call is there. */
    private offer(methods: ReadonlySet<string>): void {
        const offered: Partial<ChatBackend> = {
            steerTurn: (input) => this.ask('steerTurn', input) as Promise<boolean>,
            goal: async (action) => void (await this.ask('goal', action)),
            stopTask: (taskId) => this.tell('stopTask', taskId),
            stopSubagents: (threadIds) => this.ask('stopSubagents', threadIds) as Promise<readonly string[]>,
            backgroundOutput: (taskId) => this.ask('backgroundOutput', taskId) as ReturnType<NonNullable<ChatBackend['backgroundOutput']>>,
            reconfigure: (change: BackendChange) => this.ask('reconfigure', change) as Promise<boolean>,
            declineRequest: (requestId, message) => this.settle('declineRequest', requestId, message),
            dismissRequest: (requestId) => this.settle('dismissRequest', requestId),
            setTitle: (title) => this.tell('setTitle', title),
            listSkills: () => this.ask('listSkills') as ReturnType<NonNullable<ChatBackend['listSkills']>>,
            listThreadItems: (params) => this.ask('listThreadItems', params)
        };

        Object.assign(this, Object.fromEntries(Object.entries(offered).filter(([method]) => methods.has(method))));
    }
}

function methodsOf(backend: ChatBackend): string[] {
    const names: (keyof ChatBackend)[] = [
        'steerTurn',
        'goal',
        'stopTask',
        'stopSubagents',
        'backgroundOutput',
        'reconfigure',
        'declineRequest',
        'dismissRequest',
        'setTitle',
        'listSkills',
        'listThreadItems'
    ];

    return names.filter((name) => typeof backend[name] === 'function');
}

export function hostedLaunch(kind: AgentKind, version: string | null, launch: BackendLaunch): HostedLaunch {
    const { now: _now, clock: _clock, spawn: _spawn, saveGeneratedImage: _save, owesWake, ...plain } = launch;

    return { kind, version, asksWake: owesWake !== undefined, launch: plain };
}
