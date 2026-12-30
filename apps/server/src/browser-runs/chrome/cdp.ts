import type { Readable, Writable } from 'node:stream';
import { BrowserConnection, BrowserError } from '../browser-connection.ts';

export type CdpParams = Record<string, unknown>;

interface Message {
    id?: number;
    sessionId?: string;
    method?: string;
    params?: unknown;
    result?: unknown;
    error?: { message?: string };
}

const NUL = 0;

/* The DevTools protocol over the two pipes of `--remote-debugging-pipe`: JSON messages, each ended by a NUL. */
export class CdpConnection extends BrowserConnection {
    private readonly out: Writable;
    private chunks: Uint8Array[] = [];

    constructor(out: Writable, incoming: Readable) {
        super();
        this.out = out;
        incoming.on('data', (chunk: Uint8Array) => this.receive(chunk));
        incoming.on('close', () => this.close());
        incoming.on('error', () => this.close());
        // A write to a browser that went fails here too, and its exit says so already.
        out.on('error', () => this.close());
    }

    send<T = unknown>(method: string, params: CdpParams = {}, sessionId?: string): Promise<T> {
        return this.request<T>({ method, params, ...(sessionId === undefined ? {} : { sessionId }) });
    }

    protected override write(text: string): void {
        this.out.write(`${text}\0`);
    }

    /* A frame of a screencast arrives in many chunks, so they are joined once, when its end is in. */
    private receive(chunk: Uint8Array): void {
        let rest = chunk;
        for (let end = rest.indexOf(NUL); end >= 0; end = rest.indexOf(NUL)) {
            const text = Buffer.concat([...this.chunks, rest.subarray(0, end)]).toString('utf8');
            this.chunks = [];
            rest = rest.subarray(end + 1);
            this.dispatch(JSON.parse(text) as Message);
        }
        if (rest.length > 0) {
            this.chunks.push(rest);
        }
    }

    private dispatch({ id, sessionId, method, params, result, error }: Message): void {
        if (id !== undefined) {
            this.answered(id, result, error === undefined ? null : new BrowserError(error.message ?? 'The browser refused the command'));
        } else if (method !== undefined) {
            this.happened(sessionId ?? '', method, params);
        }
    }
}
