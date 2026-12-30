import type { Readable, Writable } from 'node:stream';
import { errorText } from '../../error-text.ts';

export type CdpParams = Record<string, unknown>;
type Listener = (params: never) => void;

interface Pending {
    resolve(result: unknown): void;
    reject(error: Error): void;
}

interface Message {
    id?: number;
    sessionId?: string;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: { message?: string };
}

const NUL = 0;

/* The browser said no to a command, or went before it answered. */
export class CdpError extends Error {}

/*
 * The DevTools protocol over the two pipes of `--remote-debugging-pipe`: JSON messages, each ended by
 * a NUL. An answer finds its command by id, so a slow command holds up no other.
 */
export class CdpConnection {
    private readonly out: Writable;
    private readonly pending = new Map<number, Pending>();
    private readonly listeners = new Map<string, Listener[]>();
    private chunks: Uint8Array[] = [];
    private lastId = 0;
    private closed = false;

    constructor(out: Writable, incoming: Readable) {
        this.out = out;
        incoming.on('data', (chunk: Uint8Array) => this.receive(chunk));
        incoming.on('close', () => this.close());
        incoming.on('error', () => this.close());
        // A write to a browser that went fails here too, and its exit says so already.
        out.on('error', () => this.close());
    }

    send<T = unknown>(method: string, params: CdpParams = {}, sessionId?: string): Promise<T> {
        if (this.closed) {
            return Promise.reject(new CdpError('The browser is gone'));
        }
        this.lastId += 1;
        const id = this.lastId;
        const answer = new Promise<T>((resolve, reject) => {
            this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
        });
        this.out.write(`${JSON.stringify({ id, method, params, ...(sessionId === undefined ? {} : { sessionId }) })}\0`);
        return answer;
    }

    /* Hears an event of one session until the returned function is called. */
    on<T>(sessionId: string, method: string, listener: (params: T) => void): () => void {
        const key = `${sessionId}\n${method}`;
        const heard = this.listeners.get(key) ?? [];
        heard.push(listener as Listener);
        this.listeners.set(key, heard);
        return () => {
            const left = (this.listeners.get(key) ?? []).filter((candidate) => candidate !== (listener as Listener));
            if (left.length === 0) {
                this.listeners.delete(key);
            } else {
                this.listeners.set(key, left);
            }
        };
    }

    close(): void {
        if (this.closed) {
            return;
        }
        this.closed = true;
        this.listeners.clear();
        for (const { reject } of this.pending.values()) {
            reject(new CdpError('The browser is gone'));
        }
        this.pending.clear();
    }

    /* A frame of a screencast arrives in many chunks, so they are joined once, when its end is in. */
    private receive(chunk: Uint8Array): void {
        let rest = chunk;
        for (let end = rest.indexOf(NUL); end >= 0; end = rest.indexOf(NUL)) {
            const text = Buffer.concat([...this.chunks, rest.subarray(0, end)]).toString('utf8');
            this.chunks = [];
            rest = rest.subarray(end + 1);
            this.dispatch(text);
        }
        if (rest.length > 0) {
            this.chunks.push(rest);
        }
    }

    private dispatch(text: string): void {
        const message = JSON.parse(text) as Message;
        if (message.id !== undefined) {
            const waiting = this.pending.get(message.id);
            this.pending.delete(message.id);
            if (message.error !== undefined) {
                waiting?.reject(new CdpError(message.error.message ?? 'The browser refused the command'));
            } else {
                waiting?.resolve(message.result);
            }
            return;
        }
        if (message.method === undefined) {
            return;
        }
        for (const listener of [...(this.listeners.get(`${message.sessionId ?? ''}\n${message.method}`) ?? [])]) {
            try {
                listener(message.params as never);
            } catch (e) {
                console.error(`Handling ${message.method} of an agent's browser failed:`, errorText(e));
            }
        }
    }
}
