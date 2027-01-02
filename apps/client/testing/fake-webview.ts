import { expect } from 'bun:test';

/* Electron's `<webview>` as far as the browser registry drives it: it records what it was told, and a test plays its events. */
export class FakeWebview {
    style = { opacity: '' };
    attributes = new Map<string, string>();
    loads: string[] = [];
    removed = false;
    history = 0;
    listeners = new Map<string, ((event: unknown) => void)[]>();
    private readonly contentsId: number;

    constructor(contentsId: number) {
        this.contentsId = contentsId;
    }

    getWebContentsId(): number {
        return this.contentsId;
    }

    getURL(): string {
        return this.loads.at(-1) ?? 'about:blank';
    }

    getTitle(): string {
        return '';
    }

    canGoBack(): boolean {
        return false;
    }

    canGoForward(): boolean {
        return false;
    }

    setAttribute(name: string, value: string): void {
        this.attributes.set(name, value);
    }

    addEventListener(name: string, listener: (event: unknown) => void): void {
        this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
    }

    emit(name: string, event: unknown = { type: name }): void {
        for (const listener of this.listeners.get(name) ?? []) {
            listener(event);
        }
    }

    async attach(): Promise<void> {
        this.emit('dom-ready');
        await Promise.resolve();
        await Promise.resolve();
    }

    remove(): void {
        this.removed = true;
    }

    async loadURL(url: string): Promise<void> {
        this.loads.push(url);
    }

    goBack(): void {
        this.history++;
    }

    goForward(): void {
        this.history++;
    }

    reload(): void {
        this.history++;
    }

    reloadIgnoringCache(): void {
        this.history++;
    }
}

export function setGlobal(name: string, value: unknown): void {
    Object.defineProperty(globalThis, name, { configurable: true, value });
}

/* Notes what `names` are now and answers what puts them back. */
export function keepGlobals(names: readonly string[]): () => void {
    const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);

    return () => {
        for (const [name, descriptor] of originals) {
            if (descriptor) {
                Object.defineProperty(globalThis, name, descriptor);
            } else {
                Reflect.deleteProperty(globalThis, name);
            }
        }
    };
}

/* A `document` that makes nothing but webviews, each added to `elements`, the first with contents id 100. */
export function installWebviewDocument(elements: FakeWebview[]): void {
    setGlobal('document', {
        createElement: (tag: string) => {
            expect(tag).toBe('webview');
            const element = new FakeWebview(100 + elements.length);
            elements.push(element);

            return element;
        }
    });
}
