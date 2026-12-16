import type { PrintPageSize } from '@ruimte/desktop-bridge';
import { createContext, createElement, useContext, useLayoutEffect, useState, type ComponentType, type ReactNode } from 'react';
import { desktop } from '@/desktop/bridge';
import { Refused } from '@/extensions/host/refused';

export interface RenderOptions {
    format: 'pdf';
    theme?: 'light' | 'dark';
    page?: { size?: PrintPageSize; landscape?: boolean; margins?: 'default' | 'none' };
    css?: string;
    signal?: AbortSignal;
}

export interface Rendered {
    bytes: Uint8Array;
    mime: string;
}

/* The components of a render that are not drawn yet, each by the token of its `useRenderReady`. */
export class RenderHolds {
    private readonly pending = new Set<object>();
    private readonly released = new WeakSet<object>();

    hold(token: object): () => void {
        if (!this.released.has(token)) {
            this.pending.add(token);
        }

        return () => {
            this.pending.delete(token);
        };
    }

    release(token: object): void {
        this.released.add(token);
        this.pending.delete(token);
    }

    get done(): boolean {
        return this.pending.size === 0;
    }
}

export interface PrintJob {
    // A fresh drawing per render, so a failure or a hold of the one before never carries over.
    id: number;
    node: ReactNode;
    theme: 'light' | 'dark';
    css: string | null;
    width: number;
    holds: RenderHolds;
    mounted(root: HTMLElement): void;
    settled(): void;
    failed(error: unknown): void;
}

/* Where a render stands, and whether the window is still on the machine and project it began on. */
export interface RenderScope {
    current(): boolean;
}

export const PRINT_ROOT_ID = 'ruimte-print-root';
const ROOT_ID = PRINT_ROOT_ID;
const PRINTING_CLASS = 'ruimte-printing';
const PDF_MIME = 'application/pdf';
// Long enough for a page of Mermaid diagrams and images over a remote machine, short enough that a stuck one answers.
const READY_DEADLINE_MS = 20_000;
// Once everything said it is drawn, a drawing that finishes after its own load (a Mermaid diagram) gets this long of quiet.
const QUIET_MS = 400;
const CHECK_EVERY_MS = 100;
const CSS_PIXELS_PER_INCH = 96;
// What `printToPDF` leaves around a page unless asked for none.
const DEFAULT_MARGIN_INCHES = 0.4;
const PAGE_INCHES: Readonly<Record<PrintPageSize, readonly [number, number]>> = {
    A4: [8.27, 11.69],
    A3: [11.69, 16.54],
    Letter: [8.5, 11],
    Legal: [8.5, 14]
};

// Hides the rest of the window in print, and keeps a diagram, a table row or a heading on one page.
const PRINT_STYLES = `
#${ROOT_ID} { position: fixed; top: 0; left: -10000px; pointer-events: none; }
#${ROOT_ID} img, #${ROOT_ID} svg { max-width: 100%; height: auto; }
#${ROOT_ID} pre, #${ROOT_ID} tr, #${ROOT_ID} figure, #${ROOT_ID} img, #${ROOT_ID} svg, #${ROOT_ID} blockquote { break-inside: avoid; }
#${ROOT_ID} h1, #${ROOT_ID} h2, #${ROOT_ID} h3, #${ROOT_ID} h4, #${ROOT_ID} h5, #${ROOT_ID} h6 { break-after: avoid; break-inside: avoid; }
@media print {
    html.${PRINTING_CLASS}, html.${PRINTING_CLASS} body { height: auto !important; overflow: visible !important; }
    html.${PRINTING_CLASS} body > :not(#${ROOT_ID}) { display: none !important; }
    html.${PRINTING_CLASS} #${ROOT_ID} { position: static; left: auto; width: auto !important; }
}
`;

let job: PrintJob | null = null;
let jobs = 0;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<() => void>();

function setJob(next: PrintJob | null): void {
    job = next;

    for (const listener of listeners) {
        listener();
    }
}

export function subscribePrintJob(listener: () => void): () => void {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
}

/* What a render draws now, or null between renders. */
export function currentPrintJob(): PrintJob | null {
    return job;
}

export const RenderHoldsContext = createContext<RenderHolds | null>(null);

/* Holds the render it is drawn in until `ready()`; outside a render it holds nothing. */
export function useRenderReady(): () => void {
    const holds = useContext(RenderHoldsContext);
    const [token] = useState(() => ({}));

    // A layout effect runs before the passive one that says the drawing settled, so the hold is there when that is read.
    useLayoutEffect(() => holds?.hold(token), [holds, token]);

    return () => holds?.release(token);
}

/* The width a page leaves to draw on, in CSS pixels, so a drawing lays out as it prints. */
export function printWidth(page: RenderOptions['page']): number {
    const [width, height] = PAGE_INCHES[page?.size ?? 'A4'];
    const across = page?.landscape === true ? height : width;
    const margins = page?.margins === 'none' ? 0 : 2 * DEFAULT_MARGIN_INCHES;

    return Math.round((across - margins) * CSS_PIXELS_PER_INCH);
}

/*
 * An extension's own styles, held to the print root so none reaches the rest of the window. Each rule is parsed and
 * written again before it goes inside `@scope`, so a stray brace in the text cannot close the scope.
 */
export function scopedCss(css: string): string {
    const sheet = new CSSStyleSheet();

    sheet.replaceSync(css);

    const rules = [...sheet.cssRules].map((rule) => rule.cssText).join('\n');

    return `@scope (#${ROOT_ID}) {\n${rules}\n}`;
}

function ensureStyles(): void {
    if (document.getElementById(`${ROOT_ID}-styles`) !== null) {
        return;
    }

    const style = document.createElement('style');

    style.id = `${ROOT_ID}-styles`;
    style.textContent = PRINT_STYLES;
    document.head.append(style);
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/* Throws once the render may not go on: the extension stopped it, or the window went to another machine or project. */
function assertGoing(scope: RenderScope, signal: AbortSignal | undefined): void {
    if (signal?.aborted === true) {
        throw new Refused('cancelled', 'The render was stopped');
    }

    if (!scope.current()) {
        throw new Refused('unavailable', 'The window moved to another machine or project during this render');
    }
}

interface Progress {
    root: HTMLElement | null;
    settled: boolean;
    error: unknown;
}

/* An image that finished without a picture, for a render that must not print a broken one. */
function brokenImage(root: HTMLElement): HTMLImageElement | undefined {
    return [...root.querySelectorAll('img')].find((image) => image.complete && image.naturalWidth === 0);
}

/*
 * Settles once lazy parts loaded, every `useRenderReady` was called, fonts and images loaded and nothing changed for a
 * moment. Throws what failed inside, an image that did not load, a stop, or the deadline.
 */
async function drawn(progress: Progress, holds: RenderHolds, scope: RenderScope, signal: AbortSignal | undefined): Promise<HTMLElement> {
    const started = Date.now();
    let lastChange = started;
    const observer = new MutationObserver(() => {
        lastChange = Date.now();
    });
    let observed: HTMLElement | null = null;

    try {
        while (Date.now() - started < READY_DEADLINE_MS) {
            assertGoing(scope, signal);

            if (progress.error !== null) {
                throw progress.error;
            }

            const root = progress.root;

            if (root !== null && observed === null) {
                observed = root;
                observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
            }

            if (root !== null && progress.settled && holds.done) {
                const images = [...root.querySelectorAll('img')];

                // A lazy image outside the viewport never loads, and this root is outside it. Set once, since every set is a change.
                for (const image of images) {
                    if (image.loading !== 'eager') {
                        image.loading = 'eager';
                    }
                }

                const broken = brokenImage(root);

                if (broken !== undefined) {
                    throw new Refused('failed', `An image did not load: ${broken.getAttribute('src') ?? ''}`);
                }

                if (document.fonts.status === 'loaded' && images.every((image) => image.complete) && Date.now() - lastChange >= QUIET_MS) {
                    return root;
                }
            }

            await delay(CHECK_EVERY_MS);
        }

        throw new Refused('timeout', 'What it draws did not finish drawing in time');
    } finally {
        observer.disconnect();
    }
}

function asRefusal(error: unknown): Refused {
    if (error instanceof Refused) {
        return error;
    }

    return new Refused('failed', `What it draws failed: ${error instanceof Error ? error.message : String(error)}`);
}

async function renderNow(node: ReactNode, options: RenderOptions, scope: RenderScope): Promise<Rendered> {
    assertGoing(scope, options.signal);

    const print = desktop()?.printToPdf;

    if (print === undefined) {
        throw new Refused('unsupported', 'Only the desktop app renders a PDF');
    }

    ensureStyles();

    const progress: Progress = { root: null, settled: false, error: null };
    const holds = new RenderHolds();

    jobs += 1;
    setJob({
        id: jobs,
        node,
        theme: options.theme ?? currentTheme(),
        css: options.css === undefined ? null : scopedCss(options.css),
        width: printWidth(options.page),
        holds,
        mounted: (root) => {
            progress.root = root;
        },
        settled: () => {
            progress.settled = true;
        },
        failed: (error) => {
            progress.error ??= asRefusal(error);
        }
    });

    try {
        await drawn(progress, holds, scope, options.signal);
        document.documentElement.classList.add(PRINTING_CLASS);

        const bytes = await print({
            pageSize: options.page?.size ?? 'A4',
            landscape: options.page?.landscape === true,
            margins: options.page?.margins ?? 'default'
        });

        assertGoing(scope, options.signal);

        return { bytes, mime: PDF_MIME };
    } finally {
        document.documentElement.classList.remove(PRINTING_CLASS);
        setJob(null);
    }
}

function currentTheme(): 'light' | 'dark' {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/*
 * Draws `node` in this window, as Ruimte draws it, and prints that alone to a PDF. One render at a time; one that waits
 * checks its stop and its scope again once its turn comes.
 */
export function renderPdf(node: ReactNode, options: RenderOptions, scope: RenderScope): Promise<Rendered> {
    const run = queue.then(() => renderNow(node, options, scope));

    queue = run.catch(() => undefined);

    return stoppable(run, options.signal);
}

// A stop answers at once, also while the render waits its turn; once the turn comes the render sees the stop and ends.
function stoppable<Value>(run: Promise<Value>, signal: AbortSignal | undefined): Promise<Value> {
    if (signal === undefined) {
        return run;
    }

    return new Promise((resolve, reject) => {
        const stop = (): void => reject(new Refused('cancelled', 'The render was stopped'));

        if (signal.aborted) {
            stop();
        }

        signal.addEventListener('abort', stop, { once: true });
        void run.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}

type FileDocument = ComponentType<{ path: string; text: string; readImage: (path: string) => Promise<Blob> }>;

let fileDocument: FileDocument | null = null;

/* Handed over from `files`, which draws a document as its node does and which this folder cannot import. */
export function provideFileDocument(component: FileDocument): void {
    fileDocument = component;
}

/* Whether `files` has a document view of the file at `path`: markdown alone. */
export function isDocumentPath(path: string): boolean {
    return /\.(md|markdown|mdx)$/i.test(path);
}

/*
 * How `files` draws the document at `path`, or null for a file it has no document view of. Its images come only from
 * `readImage`, never from the file viewer, which reads any path the client may.
 */
export function fileDocumentOf(path: string, text: string, readImage: (path: string) => Promise<Blob>): ReactNode | null {
    const Document = fileDocument;

    if (Document === null || !isDocumentPath(path)) {
        return null;
    }

    return createElement(Document, { path, text, readImage });
}
