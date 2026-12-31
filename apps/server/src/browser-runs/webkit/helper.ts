import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { BrowserConnection, BrowserError } from '../browser-connection.ts';
import { startBrowser, type RunningBrowser } from '../browser-process.ts';

const LINE_FEED = 0x0a;

interface Message {
    id?: number;
    result?: unknown;
    error?: { code: string; message: string };
    page?: string;
    method?: string;
    params?: unknown;
}

/* A command the helper refused, with the reason as a word the driver acts on. */
export class HelperError extends BrowserError {
    readonly code: string;

    constructor(code: string, message: string) {
        super(message);
        this.code = code;
    }
}

/* The helper's own protocol (`apps/webkit-pages/README.md`): a line of JSON per message, over its stdin and stdout. */
export class HelperConnection extends BrowserConnection {
    private readonly out: Writable;
    private chunks: Uint8Array[] = [];

    constructor(out: Writable, incoming: Readable) {
        super();
        this.out = out;
        incoming.on('data', (chunk: Uint8Array) => this.receive(chunk));
        incoming.on('close', () => this.close());
        incoming.on('error', () => this.close());
        out.on('error', () => this.close());
    }

    send<T = unknown>(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<T> {
        return this.request<T>({ method, params });
    }

    protected override write(text: string): void {
        this.out.write(`${text}\n`);
    }

    /* A picture arrives in many chunks, so they are joined once, when its end is in. */
    private receive(chunk: Uint8Array): void {
        let rest = chunk;
        for (let end = rest.indexOf(LINE_FEED); end >= 0; end = rest.indexOf(LINE_FEED)) {
            const text = Buffer.concat([...this.chunks, rest.subarray(0, end)]).toString('utf8');
            this.chunks = [];
            rest = rest.subarray(end + 1);
            this.dispatch(JSON.parse(text) as Message);
        }
        if (rest.length > 0) {
            this.chunks.push(rest);
        }
    }

    private dispatch({ id, result, error, page, method, params }: Message): void {
        if (id !== undefined) {
            this.answered(id, result, error === undefined ? null : new HelperError(error.code, error.message));
        } else if (page !== undefined && method !== undefined) {
            this.happened(page, method, params);
        }
    }
}

/* Beside the daemon in a build of a Mac, and in a checkout where `apps/webkit-pages` builds it. */
export function findWebkitHelper(): string | null {
    if (process.platform !== 'darwin') {
        return null;
    }
    const packaged = join(dirname(process.execPath), 'native', 'webkit-pages');
    const built = resolve(import.meta.dir, '../../../../webkit-pages/.build/release/webkit-pages');
    return [packaged, built].find((path) => existsSync(path)) ?? null;
}

interface StartOptions {
    path: string;
    profile: string;
    ports: readonly number[];
    /* The process ended without being asked to, after it had started. */
    crashed(): void;
    signal: AbortSignal;
}

export function startWebkit({ path, profile, ports, crashed, signal }: StartOptions): Promise<RunningBrowser<HelperConnection>> {
    return startBrowser({
        name: 'WebKit',
        path,
        args: ['--profile', profile],
        stdio: ['pipe', 'pipe', 'ignore'],
        profile,
        prepare: async () => void (await mkdir(profile, { recursive: true, mode: 0o700 })),
        connect: async (child) => {
            const connection = new HelperConnection(child.stdin!, child.stdout!);
            await connection.send('refuse', { ports });
            return connection;
        },
        crashed,
        signal
    });
}
