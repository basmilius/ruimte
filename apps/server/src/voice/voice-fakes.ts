import type { ChatInfo, ChatItem, ChatRequestSummary } from '@ruimte/contracts';
import { liveSessionBody, type LiveEvent, type LiveSessionAnswer, type LiveSessionRequest } from '@ruimte/voice';
import type { VoiceCaller } from '../actions/context.ts';
import type { VoiceClock } from './clock.ts';
import { LiveError, type OpenAiLive } from './openai-live.ts';
import { LiveSideband, type LiveSocket, type SidebandHandlers } from './sideband.ts';
import type { VoiceChatEvent, VoiceFollowChats } from './voice-follower.ts';

/* A session on a machine with no project open, which follows nothing it sets going. */
export function voiceCaller(overrides: Partial<VoiceCaller> = {}): VoiceCaller {
    return {
        sessionId: 'session-1',
        owner: { clientId: 'client-1', sceneId: 'scene-1' },
        projectId: 'project-1',
        projects: {
            machine: { id: 'machine-a', label: 'Studio' },
            open: async () => [],
            chats: async () => null,
            switchTo: () => Promise.reject(new Error('This session moves to no other project'))
        },
        timeZone: 'Europe/Amsterdam',
        follow: {
            expectPrompt: () => ({ bind: () => undefined, drop: () => undefined }),
            started: () => undefined,
            cleared: () => undefined
        },
        ...overrides
    };
}

export class FakeClock implements VoiceClock {
    #now = 1_000_000;
    #timers: { at: number; run: () => void; cancelled: boolean }[] = [];

    now(): number {
        return this.#now;
    }

    after(ms: number, run: () => void): () => void {
        const timer = { at: this.#now + ms, run, cancelled: false };
        this.#timers.push(timer);
        return () => {
            timer.cancelled = true;
        };
    }

    get pending(): number {
        return this.#timers.filter((timer) => !timer.cancelled).length;
    }

    advance(ms: number): void {
        this.#now += ms;
        const due = this.#timers.filter((timer) => !timer.cancelled && timer.at <= this.#now).sort((left, right) => left.at - right.at);
        this.#timers = this.#timers.filter((timer) => !due.includes(timer) && !timer.cancelled);
        for (const timer of due) {
            timer.run();
        }
    }
}

/* A socket a test opens, feeds and closes by hand, and reads what the daemon sent on it. */
export class FakeSocket implements LiveSocket {
    readonly url: string;
    readonly key: string;
    readonly sent: LiveEvent[] = [];
    closedWith: number | null = null;
    #open: (() => void)[] = [];
    #message: ((data: string) => void)[] = [];
    #close: ((code: number) => void)[] = [];

    constructor(url: string, key: string) {
        this.url = url;
        this.key = key;
    }

    send(data: string): void {
        this.sent.push(JSON.parse(data) as LiveEvent);
    }

    close(code = 1000): void {
        this.drop(code);
    }

    onOpen(listener: () => void): void {
        this.#open.push(listener);
    }

    onMessage(listener: (data: string) => void): void {
        this.#message.push(listener);
    }

    onClose(listener: (code: number) => void): void {
        this.#close.push(listener);
    }

    open(): void {
        for (const listener of this.#open) {
            listener();
        }
    }

    receive(event: LiveEvent | string): void {
        const data = typeof event === 'string' ? event : JSON.stringify(event);
        for (const listener of this.#message) {
            listener(data);
        }
    }

    /* The other end went, or the daemon closed it. */
    drop(code = 1006): void {
        if (this.closedWith !== null) {
            return;
        }
        this.closedWith = code;
        for (const listener of this.#close) {
            listener(code);
        }
    }

    sentOf(type: string): LiveEvent[] {
        return this.sent.filter((event) => event.type === type);
    }
}

/* A tool call as GPT-Live sends it on the sideband. */
export function functionCall(callId: string, args: Record<string, unknown>, tool = 'communicate'): LiveEvent {
    return {
        type: 'response.event',
        delegation_id: 'delegation-1',
        event: { type: 'response.output_item.done', item: { type: 'function_call', call_id: callId, name: tool, arguments: JSON.stringify(args) } }
    };
}

interface Pending<Value> {
    resolve(value: Value): void;
    reject(error: unknown): void;
}

export interface FakeAttach {
    socket: FakeSocket;
    sideband: LiveSideband;
    pending: Pending<LiveSideband>;
    signal: AbortSignal;
}

/*
 * GPT-Live as a test drives it: every mint and attach waits until the test answers it, so a test can stop,
 * fail or lose anything between any two steps of a start.
 */
export class FakeLive implements OpenAiLive {
    readonly clock: FakeClock;
    readonly mints: { key: string; body: Record<string, unknown>; signal: AbortSignal; pending: Pending<LiveSessionAnswer> }[] = [];
    readonly attaches: FakeAttach[] = [];
    readonly closed: string[] = [];
    #minted = 0;
    #mintWaiters: { count: number; resolve: () => void }[] = [];

    constructor(clock: FakeClock) {
        this.clock = clock;
    }

    mint(key: string, request: LiveSessionRequest, signal: AbortSignal): Promise<LiveSessionAnswer> {
        const pending = Promise.withResolvers<LiveSessionAnswer>();
        this.mints.push({ key, body: liveSessionBody(request, 'phone'), signal, pending });
        const due = this.#mintWaiters.filter((waiter) => waiter.count <= this.mints.length);
        this.#mintWaiters = this.#mintWaiters.filter((waiter) => !due.includes(waiter));
        for (const waiter of due) {
            waiter.resolve();
        }
        return pending.promise;
    }

    /* Resolves once this many mints came, for a start that reads the disk before it mints. */
    minting(count: number): Promise<void> {
        if (this.mints.length >= count) {
            return Promise.resolve();
        }
        return new Promise((resolve) => this.#mintWaiters.push({ count, resolve }));
    }

    attach(key: string, sessionId: string, handlers: SidebandHandlers, signal: AbortSignal): Promise<LiveSideband> {
        const pending = Promise.withResolvers<LiveSideband>();
        const socket = new FakeSocket(`fake://${sessionId}`, key);
        const sideband = new LiveSideband(socket, this.clock, handlers);
        this.attaches.push({ socket, sideband, pending, signal });
        signal.addEventListener('abort', () => pending.reject(new LiveError('voice-cancelled', 'The Voice start was stopped')), { once: true });
        return pending.promise;
    }

    async close(_key: string, sessionId: string): Promise<void> {
        this.closed.push(sessionId);
    }

    /* Answers the newest mint with a new session. */
    answerMint(): string {
        const sessionId = `live_${++this.#minted}`;
        this.mints.at(-1)!.pending.resolve({ session: { id: sessionId }, transport: { type: 'webrtc', sdp: `answer-of-${sessionId}` } });
        return sessionId;
    }

    failMint(error: unknown): void {
        this.mints.at(-1)!.pending.reject(error);
    }

    /* Opens the attach, which hands the session its sideband. */
    answerAttach(): FakeAttach {
        const attach = this.attaches.at(-1)!;
        attach.socket.open();
        attach.pending.resolve(attach.sideband);
        return attach;
    }

    failAttach(): void {
        this.attaches.at(-1)!.pending.reject(new LiveError('voice-attach-failed', 'The machine could not attach to the GPT-Live session'));
    }
}

export { settle } from '../testing/settle.ts';

/* The daemon's chats as the follower hears them: a test sets a chat's thread and says that it changed. */
export class FakeChats implements VoiceFollowChats {
    readonly #sinks = new Set<(event: VoiceChatEvent) => void>();
    readonly #threads = new Map<string, { items: ChatItem[]; info: Pick<ChatInfo, 'status' | 'activeTurnId' | 'requests'> }>();

    observe(sink: (event: VoiceChatEvent) => void): () => void {
        this.#sinks.add(sink);
        return () => {
            this.#sinks.delete(sink);
        };
    }

    thread(chatId: string): { items: readonly ChatItem[]; info: Pick<ChatInfo, 'status' | 'activeTurnId' | 'requests'> } | null {
        return this.#threads.get(chatId) ?? null;
    }

    waiting(): { chatId: string; requests: readonly ChatRequestSummary[] }[] {
        return [...this.#threads].flatMap(([chatId, { info }]) => (info.requests === undefined ? [] : [{ chatId, requests: info.requests }]));
    }

    get listening(): number {
        return this.#sinks.size;
    }

    /* Sets where a chat stands and tells every observer, as an item of that chat going out would. */
    set(chatId: string, items: ChatItem[], info: Pick<ChatInfo, 'status' | 'activeTurnId' | 'requests'>, type: 'item' | 'info' | 'delta' = 'item'): void {
        this.#threads.set(chatId, { items, info });
        for (const sink of this.#sinks) {
            sink({ event: 'chat.event', payload: { chatId, event: { type } } });
        }
    }
}
