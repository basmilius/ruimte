import type { BackendCalls, BackendEvent, BackendHost, ChatBackend } from '@adecore/agents/chat';
import { CHAT_METHODS, receivedError, sentError, type ChatMessage, type ChatRequest, type HeldChat, type HostedLaunch } from './chat-protocol.ts';
import { WaitingRequests } from './waiting-requests.ts';

export type MakeBackend = (launch: HostedLaunch, installed: () => string | null, calls: BackendCalls, host: BackendHost) => ChatBackend;

interface Asked {
    message: Extract<ChatMessage, { type: 'chat.ask' }>;
    resolve(value: unknown): void;
    reject(error: Error): void;
}

interface Chat {
    key: string;
    /* Null when it could not be made, which the first call hears. */
    backend: ChatBackend | null;
    failure: unknown;
    version: string | null;
    said: { running: boolean; pid: number | null };
    seq: number;
    /* What no daemon put in the thread yet, oldest first. */
    unheard: Extract<ChatMessage, { type: 'chat.event' }>[];
    waiting: WaitingRequests;
    asked: Map<number, Asked>;
    /* What a daemon that made way left; undefined while one hears the chat. */
    left: unknown;
    dropped: boolean;
}

/*
 * The backends of the chats, inside the process host. A daemon that goes says so and leaves a note
 * with every chat that has to go on; what it leaves without one ends, since nobody knows its thread.
 */
export class HostChats {
    private readonly make: MakeBackend;
    /* Runs once a chat is gone, for a host that waits to be empty. */
    private readonly emptied: () => void;
    private readonly chats = new Map<string, Chat>();
    private send: ((message: ChatMessage) => void) | null = null;
    private nextAsk = 1;

    constructor(make: MakeBackend, emptied: () => void) {
        this.make = make;
        this.emptied = emptied;
    }

    get size(): number {
        return this.chats.size;
    }

    connect(send: (message: ChatMessage) => void): void {
        this.send = send;
    }

    disconnect(): void {
        this.send = null;

        for (const chat of [...this.chats.values()]) {
            if (chat.left === undefined) {
                this.drop(chat);
            }
        }
    }

    held(): HeldChat[] {
        return [...this.chats.values()].flatMap((chat) => {
            const { backend } = chat;

            return backend === null || chat.dropped || chat.left === undefined
                ? []
                : [
                      {
                          key: chat.key,
                          left: chat.left,
                          running: backend.running,
                          pid: backend.pid,
                          methods: CHAT_METHODS.filter((method) => typeof backend[method] === 'function'),
                          acknowledgesTurns: backend.acknowledgesTurns === true,
                          requests: chat.waiting.list()
                      }
                  ];
        });
    }

    receive(request: ChatRequest): void {
        if (request.type === 'chat.make') {
            this.start(request.key, request.launch);

            return;
        }

        const chat = this.chats.get(request.key);

        if (chat === undefined || chat.dropped) {
            return;
        }

        switch (request.type) {
            case 'chat.call':
                chat.version = request.version;
                void this.call(chat, request);
                break;
            case 'chat.told': {
                const asked = chat.asked.get(request.ask);
                chat.asked.delete(request.ask);

                if (request.error === undefined) {
                    asked?.resolve(request.value);
                } else {
                    asked?.reject(receivedError(request.error));
                }

                break;
            }
            case 'chat.heard':
                this.heard(chat, request.seq);
                break;
            case 'chat.leave':
                this.heard(chat, request.seq);
                chat.left = request.left;
                break;
            case 'chat.take':
                this.take(chat);
                break;
            case 'chat.drop':
                this.drop(chat);
                break;
        }
    }

    end(): void {
        for (const chat of [...this.chats.values()]) {
            this.drop(chat);
        }
    }

    private start(key: string, launch: HostedLaunch): void {
        const chat: Chat = {
            key,
            backend: null,
            failure: null,
            version: launch.version,
            said: { running: false, pid: null },
            seq: 0,
            unheard: [],
            waiting: new WaitingRequests(),
            asked: new Map(),
            left: undefined,
            dropped: false
        };
        this.chats.set(key, chat);

        const calls: BackendCalls = {
            saveGeneratedImage: (...args) => this.ask(chat, 'saveGeneratedImage', args),
            ...(launch.asksWake ? { owesWake: () => this.ask(chat, 'owesWake', []) } : {})
        };

        try {
            chat.backend = this.make(launch, () => chat.version, calls, { onEvent: (event) => this.say(chat, event) });
        } catch (e) {
            chat.failure = e;
        }
    }

    private async call(chat: Chat, { call, method, args }: Extract<ChatRequest, { type: 'chat.call' }>): Promise<void> {
        const { key, backend } = chat;

        try {
            if (backend === null) {
                throw chat.failure;
            }

            if (method === 'respondApproval' || method === 'respondQuestion' || method === 'declineRequest' || method === 'dismissRequest') {
                chat.waiting.settle(String(args[0]));
            }

            const run = CHAT_METHODS.includes(method) ? (backend[method] as ((...values: unknown[]) => unknown) | undefined) : undefined;

            if (run === undefined) {
                throw new Error(`This agent does not take ${method}`);
            }

            const value = await run.apply(backend, args);
            this.reportState(chat);
            this.send?.({ type: 'chat.answer', key, call, value });
        } catch (e) {
            this.reportState(chat);
            this.send?.({ type: 'chat.answer', key, call, error: sentError(e) });
        }
    }

    private say(chat: Chat, event: BackendEvent): void {
        chat.waiting.heard(event);
        const message = { type: 'chat.event' as const, key: chat.key, seq: ++chat.seq, event };
        chat.unheard.push(message);

        if (chat.left === undefined) {
            this.reportState(chat);
            this.send?.(message);
        }
    }

    private ask(chat: Chat, method: 'owesWake' | 'saveGeneratedImage', args: unknown[]): Promise<never> {
        const message = { type: 'chat.ask' as const, key: chat.key, ask: this.nextAsk++, method, args };

        return new Promise((resolve, reject) => {
            chat.asked.set(message.ask, { message, resolve: resolve as (value: unknown) => void, reject });

            if (chat.left === undefined) {
                this.send?.(message);
            }
        });
    }

    private take(chat: Chat): void {
        chat.left = undefined;
        this.reportState(chat);

        for (const message of [...chat.unheard, ...[...chat.asked.values()].map((asked) => asked.message)]) {
            this.send?.(message);
        }
    }

    private heard(chat: Chat, seq: number): void {
        const first = chat.unheard.findIndex((message) => message.seq > seq);
        chat.unheard = first === -1 ? [] : chat.unheard.slice(first);
    }

    private reportState(chat: Chat): void {
        const { running, pid } = chat.backend ?? { running: false, pid: null };

        if (chat.left === undefined && (running !== chat.said.running || pid !== chat.said.pid)) {
            chat.said = { running, pid };
            this.send?.({ type: 'chat.state', key: chat.key, running, pid });
        }
    }

    /* Ends the CLI and forgets the chat once everything the CLI started is gone too. */
    private drop(chat: Chat): void {
        if (chat.dropped) {
            return;
        }

        chat.dropped = true;
        chat.asked.clear();

        void Promise.resolve(chat.backend?.dispose())
            .catch(() => undefined)
            .then(() => {
                this.chats.delete(chat.key);
                this.emptied();
            });
    }
}
