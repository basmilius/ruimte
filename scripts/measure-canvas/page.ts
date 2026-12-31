import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface TraceEvent {
    readonly name: string;
    readonly dur?: number;
}

interface Target {
    readonly type: string;
    readonly url: string;
    readonly webSocketDebuggerUrl: string;
}

/* Runs in the page: notes every frame, and when the canvas last grew a body or showed an HTML page. */
const RECORDER = `(() => {
    const state = window.__measure = { on: false, moving: false, start: 0, frames: [], grew: 0, shown: 0, elements: 0, pages: 0 };
    const seen = () => [...document.getElementsByTagName('webview')].filter((page) => page.style.opacity !== '0').length;
    let last = performance.now();
    const frame = (now) => {
        if (state.on) {
            state.frames.push(now - last);
        }
        if (state.on && !state.moving) {
            const elements = document.getElementsByTagName('*').length;
            const pages = seen();
            // A blinking caret or a spinner changes a few elements; a body adds dozens.
            if (Math.abs(elements - state.elements) > 40) { state.grew = now - state.start; state.elements = elements; }
            if (pages !== state.pages) { state.shown = now - state.start; state.pages = pages; }
        }
        last = now;
        requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
})()`;

export interface SwitchResult {
    /* Milliseconds from the click until the last body was there, and until the last HTML page was shown. */
    readonly bodies: number;
    readonly pages: number;
    readonly pageCount: number;
    readonly longestFrame: number;
    /* Everything frames took beyond their share of 60 a second. */
    readonly lost: number;
    readonly layerize: number;
    readonly requests: number;
    readonly attaches: number;
}

export interface PanResult {
    /* Frames a person sees stall, and the milliseconds of the worst of them. */
    readonly over33: number;
    readonly over50: number;
    readonly longestFrame: number;
    /* Everything frames took beyond their share of 60 a second. */
    readonly lost: number;
    readonly attaches: number;
}

/* Where the pan goes, in screen pixels: over nodes that were not on the screen yet, and back to where it began, since the next opening starts there. */
const PAN_LEGS = [
    { x: 1800, y: 0 },
    { x: 0, y: 1200 },
    { x: -3600, y: 0 },
    { x: 0, y: -2400 },
    { x: 1800, y: 1200 }
] as const;
const PAN_STEP_PX = 30;

/* Close enough to read a chat, with some six nodes in sight. */
const PAN_ZOOM = 0.45;

/* The transform of the layer that holds the nodes. */
const CAMERA = `new DOMMatrix(getComputedStyle(document.querySelector('[data-canvas-surface] .origin-top-left')).transform)`;

/* The window under measurement, driven over the DevTools protocol so that a click is a real one. */
export class MeasuredPage {
    private readonly socket: WebSocket;
    private readonly waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
    private requests: string[] = [];
    private trace: TraceEvent[] = [];
    private traceEnded: () => void = () => undefined;
    private lastId = 0;

    private constructor(socket: WebSocket) {
        this.socket = socket;
        socket.onmessage = (event) => this.received(JSON.parse(String(event.data)));
    }

    static async attach(port: number, origin: string): Promise<MeasuredPage | null> {
        const targets = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[];
        const target = targets.find((entry) => entry.type === 'page' && entry.url.startsWith(origin));

        if (target === undefined) {
            return null;
        }

        const socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise<void>((resolve, reject) => {
            socket.onopen = () => resolve();
            socket.onerror = () => reject(new Error('The window refused the DevTools connection'));
        });
        const page = new MeasuredPage(socket);
        await page.send('Page.enable');
        await page.send('Network.enable');
        // Without the keyboard, which another app may have, a menu closes as soon as it opens.
        await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });

        return page;
    }

    close(): void {
        this.socket.close();
    }

    /* Opens `url` anew with these settings in place. */
    async open(url: string, storage: Record<string, string>): Promise<void> {
        const entries = JSON.stringify(Object.entries(storage));
        await this.evaluate(`for (const [key, value] of ${entries}) { localStorage.setItem(key, value); }`);
        await this.send('Page.navigate', { url });
        await this.until(`document.readyState === 'complete' && document.querySelector('[data-canvas-surface]') !== null`, 'the canvas to open');
        await this.evaluate(RECORDER);
        await this.settled();
    }

    async zoomOut(): Promise<void> {
        const place = await this.placeOf(`document.querySelector('[data-canvas-surface]')`);

        for (let step = 0; step < 45; step++) {
            await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...place, deltaX: 0, deltaY: 20, modifiers: 2 });
        }

        await this.settled();
    }

    /* Moves over the canvas without a pause, as two fingers on a trackpad do, and measures every frame on the way. */
    async pan(): Promise<PanResult> {
        const place = await this.placeOf(`document.querySelector('[data-canvas-surface]')`);

        // The window comes back where it was, which an earlier pan may have left anywhere.
        await this.click(`document.querySelector('button[aria-label="Fit everything"]')`);
        await this.settled();

        for (let step = 0; step < 100 && (await this.evaluate<number>(`${CAMERA}.a`)) < PAN_ZOOM; step++) {
            await this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...place, deltaX: 0, deltaY: -10, modifiers: 2 });
        }

        await this.settled();
        this.requests = [];
        await this.evaluate(`Object.assign(__measure, { on: true, moving: true, frames: [] })`);

        const before = await this.evaluate<number>(`${CAMERA}.e`);

        for (const [index, leg] of PAN_LEGS.entries()) {
            const steps = Math.max(Math.abs(leg.x), Math.abs(leg.y)) / PAN_STEP_PX;

            for (let step = 0; step < steps; step++) {
                // Not waited for: a trackpad goes on whatever the window is doing.
                void this.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...place, deltaX: leg.x / steps, deltaY: leg.y / steps });
                await Bun.sleep(1000 / 60);
            }

            // Something over the canvas, such as a dialog, would take the wheel and leave perfect frames behind.
            if (index === 0 && Math.abs((await this.evaluate<number>(`${CAMERA}.e`)) - before) < 500) {
                throw new Error('The canvas did not move under the wheel');
            }
        }

        const frames = JSON.parse(
            await this.evaluate<string>(`(() => { Object.assign(__measure, { on: false, moving: false }); return JSON.stringify(__measure.frames); })()`)
        ) as number[];

        return {
            over33: frames.filter((frame) => frame > 33).length,
            over50: frames.filter((frame) => frame > 50).length,
            longestFrame: Math.max(...frames),
            lost: frames.reduce((sum, frame) => sum + Math.max(0, frame - 1000 / 60), 0),
            attaches: this.requests.filter((type) => type === 'chat.attach').length
        };
    }

    /* Goes to the other project through the switcher in the title bar and measures until the canvas is still. */
    async switchTo(name: string, from: string): Promise<SwitchResult> {
        const row = (text: string, where: string): string =>
            // The shortest match: a frame around the row holds the same words.
            `[...document.querySelectorAll('button,a,[role=menuitem],[role=menuitemradio],[role=option]')].filter((element) => element.textContent.includes(${JSON.stringify(text)}) && element.getBoundingClientRect().width > 0 && ${where}).sort((left, right) => left.textContent.length - right.textContent.length)[0]`;
        const listed = `${row(name, 'element.getBoundingClientRect().y >= 48')} !== undefined`;

        // A click that lands while the window still works can open the menu and close it again.
        for (let attempt = 0; attempt < 5 && !(await this.evaluate<boolean>(listed)); attempt++) {
            await this.click(row(from, 'element.getBoundingClientRect().y < 48'));
            await Bun.sleep(1000);
        }

        await this.until(listed, `“${name}” in the switcher`);

        this.requests = [];
        this.trace = [];
        await this.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline'] } });
        await this.evaluate(`Object.assign(__measure, { on: true, start: performance.now(), frames: [], grew: 0, shown: 0, elements: 0, pages: 0 })`);
        await this.click(row(name, 'element.getBoundingClientRect().y >= 48'));
        await this.until(`document.title.includes(${JSON.stringify(name)})`, `“${name}” to open`);
        await this.settled();

        const seen = JSON.parse(await this.evaluate<string>(`(() => { __measure.on = false; return JSON.stringify(__measure); })()`)) as {
            frames: number[];
            grew: number;
            shown: number;
            pages: number;
        };

        const ended = new Promise<void>((resolve) => {
            this.traceEnded = resolve;
        });

        await this.send('Tracing.end');
        await ended;

        const layerize = this.trace.filter((event) => event.name === 'Layerize').reduce((sum, event) => sum + (event.dur ?? 0) / 1000, 0);

        return {
            bodies: seen.grew,
            pages: seen.shown,
            pageCount: seen.pages,
            longestFrame: Math.max(...seen.frames),
            lost: seen.frames.reduce((sum, frame) => sum + Math.max(0, frame - 1000 / 60), 0),
            layerize,
            requests: this.requests.length,
            attaches: this.requests.filter((type) => type === 'chat.attach').length
        };
    }

    /* Until nothing was added to the page for a second and a half. */
    private async settled(): Promise<void> {
        const count = `document.getElementsByTagName('*').length + ':' + [...document.getElementsByTagName('webview')].filter((page) => page.style.opacity !== '0').length`;
        let before = '';
        let still = 0;

        for (let look = 0; look < 80 && still < 6; look++) {
            const now = await this.evaluate<string>(count);
            still = now === before ? still + 1 : 0;
            before = now;
            await Bun.sleep(250);
        }
    }

    private async until(expression: string, what: string): Promise<void> {
        for (let look = 0; look < 300; look++) {
            if (await this.evaluate<boolean>(expression)) {
                return;
            }

            await Bun.sleep(100);
        }

        const { data } = (await this.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 })) as { data: string };
        const picture = join(tmpdir(), 'ruimte-measure-canvas.jpg');
        writeFileSync(picture, Buffer.from(data, 'base64'));

        throw new Error(`Waited 30 seconds for ${what}; ${picture} shows the window`);
    }

    private async placeOf(element: string): Promise<{ x: number; y: number }> {
        const place = await this.evaluate<{ x: number; y: number } | null>(
            `(() => { const box = (${element})?.getBoundingClientRect(); return box ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null; })()`
        );

        if (place === null) {
            throw new Error(`Nothing on the page for ${element}`);
        }

        return place;
    }

    private async click(element: string): Promise<void> {
        const place = await this.placeOf(element);
        await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place });
        await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...place, button: 'left', buttons: 1, clickCount: 1 });
        await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...place, button: 'left', clickCount: 1 });
    }

    private async evaluate<T>(expression: string): Promise<T> {
        const answer = (await this.send('Runtime.evaluate', { expression, returnByValue: true })) as {
            result: { value: T };
            exceptionDetails?: { exception?: { description?: string } };
        };

        if (answer.exceptionDetails !== undefined) {
            throw new Error(answer.exceptionDetails.exception?.description ?? 'The page threw');
        }

        return answer.result.value;
    }

    private send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
        this.lastId += 1;
        const id = this.lastId;

        return new Promise((resolve, reject) => {
            this.waiting.set(id, { resolve, reject });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }

    private received(message: { id?: number; method?: string; params?: any; result?: unknown; error?: { message: string } }): void {
        if (message.id !== undefined) {
            const asked = this.waiting.get(message.id);
            this.waiting.delete(message.id);

            if (message.error === undefined) {
                asked?.resolve(message.result);
            } else {
                asked?.reject(new Error(message.error.message));
            }

            return;
        }

        if (message.method === 'Network.webSocketFrameSent') {
            const type = /"type":"([\w.]+)"/.exec(String(message.params.response.payloadData))?.[1];

            if (type !== undefined) {
                this.requests.push(type);
            }
        } else if (message.method === 'Tracing.dataCollected') {
            this.trace.push(...(message.params.value as TraceEvent[]));
        } else if (message.method === 'Tracing.tracingComplete') {
            this.traceEnded();
        }
    }
}
