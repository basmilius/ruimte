import { errorText } from '../error-text.ts';

type Listener = (params: never) => void;

interface Pending {
    resolve(result: unknown): void;
    reject(error: Error): void;
}

/* The browser said no to a command, or went before it answered. */
export class BrowserError extends Error {}

/*
 * What the protocols of the browsers share: an answer finds its command by id, so a slow one holds up no
 * other, and an event goes to who listens to its page. How a message travels is the subclass's.
 */
export abstract class BrowserConnection {
    private readonly pending = new Map<number, Pending>();
    private readonly listeners = new Map<string, Listener[]>();
    private lastId = 0;
    private closed = false;

    protected abstract write(text: string): void;

    /* Hears an event of one page until the returned function is called. */
    on<T>(page: string, method: string, listener: (params: T) => void): () => void {
        const key = `${page}\n${method}`;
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
            reject(new BrowserError('The browser is gone'));
        }
        this.pending.clear();
    }

    protected request<T>(message: Readonly<Record<string, unknown>>): Promise<T> {
        if (this.closed) {
            return Promise.reject(new BrowserError('The browser is gone'));
        }
        this.lastId += 1;
        const id = this.lastId;
        const answer = new Promise<T>((resolve, reject) => {
            this.pending.set(id, { resolve: resolve as (result: unknown) => void, reject });
        });
        this.write(JSON.stringify({ id, ...message }));
        return answer;
    }

    protected answered(id: number, result: unknown, refusal: string | null): void {
        const waiting = this.pending.get(id);
        this.pending.delete(id);
        if (refusal === null) {
            waiting?.resolve(result);
        } else {
            waiting?.reject(new BrowserError(refusal));
        }
    }

    protected happened(page: string, method: string, params: unknown): void {
        for (const listener of [...(this.listeners.get(`${page}\n${method}`) ?? [])]) {
            try {
                listener(params as never);
            } catch (e) {
                console.error(`Handling ${method} of an agent's browser failed:`, errorText(e));
            }
        }
    }
}
