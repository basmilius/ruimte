import { BrowserConnection, BrowserError } from '../browser-connection.ts';

interface Message {
    type: 'success' | 'error' | 'event';
    id?: number | null;
    result?: unknown;
    error?: string;
    message?: string;
    method?: string;
    params?: { context?: string | null; source?: { context?: string } };
}

/* A value of a page as WebDriver BiDi writes it. */
export interface RemoteValue {
    type: string;
    value?: unknown;
    /* Names an object that comes more than once; only its first time carries the value. */
    internalId?: string;
}

const NUMBERS: Readonly<Record<string, number>> = { NaN: Number.NaN, '-0': -0, Infinity: Number.POSITIVE_INFINITY, '-Infinity': Number.NEGATIVE_INFINITY };

/* The value itself, as JSON would hold it: a function, an element or a map keeps nothing of what it is. */
export function valueOf(remote: RemoteValue, seen: Map<string, unknown> = new Map()): unknown {
    const { type, value, internalId } = remote;
    if (value === undefined && internalId !== undefined && seen.has(internalId)) {
        return seen.get(internalId);
    }
    const keep = <T>(made: T): T => {
        if (internalId !== undefined) {
            seen.set(internalId, made);
        }
        return made;
    };
    switch (type) {
        case 'undefined':
        case 'function':
        case 'symbol':
            return undefined;
        case 'null':
            return null;
        case 'number':
            return typeof value === 'string' ? NUMBERS[value] : value;
        case 'string':
        case 'boolean':
        case 'bigint':
        case 'date':
            return value;
        case 'array': {
            const items = keep<unknown[]>([]);
            for (const item of (value as RemoteValue[] | undefined) ?? []) {
                items.push(valueOf(item, seen));
            }
            return items;
        }
        case 'object': {
            const object = keep<Record<string, unknown>>({});
            for (const [key, item] of (value as Array<[string, RemoteValue]> | undefined) ?? []) {
                object[key] = valueOf(item, seen);
            }
            return object;
        }
        default:
            return {};
    }
}

/* WebDriver BiDi over the WebSocket Firefox opens on this machine. */
export class BidiConnection extends BrowserConnection {
    private readonly socket: WebSocket;

    private constructor(socket: WebSocket) {
        super();
        this.socket = socket;
        socket.addEventListener('message', ({ data }) => this.dispatch(JSON.parse(String(data)) as Message));
        socket.addEventListener('close', () => this.close());
    }

    static open(url: string): Promise<BidiConnection> {
        const socket = new WebSocket(url);
        return new Promise((resolve, reject) => {
            socket.addEventListener('open', () => resolve(new BidiConnection(socket)));
            socket.addEventListener('error', () => reject(new Error('Firefox did not answer')));
        });
    }

    send<T = unknown>(method: string, params: Readonly<Record<string, unknown>> = {}): Promise<T> {
        return this.request<T>({ method, params });
    }

    override close(): void {
        super.close();
        this.socket.close();
    }

    protected override write(text: string): void {
        this.socket.send(text);
    }

    private dispatch({ type, id, result, error, message, method, params }: Message): void {
        if (type === 'event' && method !== undefined) {
            this.happened(params?.context ?? params?.source?.context ?? '', method, params);
            // A frame has an id of its own, so a page hears of its requests only among those of every page.
            this.happened('*', method, params);
        } else if (typeof id === 'number') {
            this.answered(id, result, type === 'error' ? new BrowserError(`${error ?? 'refused'}: ${message ?? ''}`) : null);
        }
    }
}
