import type { PrintPageSize } from '@ruimte/desktop-bridge';
import { createElement, type ComponentType, type ReactNode } from 'react';
import { desktop } from '@/desktop/bridge';

export interface RenderOptions {
    format: 'pdf';
    theme?: 'light' | 'dark';
    page?: { size?: PrintPageSize; landscape?: boolean; margins?: 'default' | 'none' };
    css?: string;
}

/* Why a render gave no PDF, in the codes of the extension API. */
export class RenderRefusal extends Error {
    readonly code: 'unavailable' | 'timeout';

    constructor(code: 'unavailable' | 'timeout', message: string) {
        super(message);
        this.code = code;
    }
}

export interface PrintJob {
    node: ReactNode;
    theme: 'light' | 'dark';
    css: string | undefined;
    mounted: (root: HTMLElement) => void;
}

export const PRINT_ROOT_ID = 'ruimte-print-root';
const ROOT_ID = PRINT_ROOT_ID;
const PRINTING_CLASS = 'ruimte-printing';
// Long enough for a page of Mermaid diagrams and images over a remote machine, short enough that a stuck one answers.
const READY_DEADLINE_MS = 20_000;
// The document counts as drawn once nothing in it changed for this long, with every image loaded.
const QUIET_MS = 400;
const CHECK_EVERY_MS = 100;

// Hides the rest of the window in print, and keeps a diagram, a table row or a heading on one page.
const PRINT_STYLES = `
#${ROOT_ID} { position: fixed; top: 0; left: -10000px; width: 794px; pointer-events: none; }
#${ROOT_ID} img, #${ROOT_ID} svg { max-width: 100%; height: auto; }
#${ROOT_ID} pre, #${ROOT_ID} tr, #${ROOT_ID} figure, #${ROOT_ID} img, #${ROOT_ID} svg, #${ROOT_ID} blockquote { break-inside: avoid; }
#${ROOT_ID} h1, #${ROOT_ID} h2, #${ROOT_ID} h3, #${ROOT_ID} h4, #${ROOT_ID} h5, #${ROOT_ID} h6 { break-after: avoid; break-inside: avoid; }
@media print {
    html.${PRINTING_CLASS}, html.${PRINTING_CLASS} body { height: auto !important; overflow: visible !important; }
    html.${PRINTING_CLASS} body > :not(#${ROOT_ID}) { display: none !important; }
    html.${PRINTING_CLASS} #${ROOT_ID} { position: static; left: auto; width: auto; }
}
`;

let job: PrintJob | null = null;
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

function ensureStyles(): void {
    if (document.getElementById(`${ROOT_ID}-styles`) !== null) {
        return;
    }

    const style = document.createElement('style');

    style.id = `${ROOT_ID}-styles`;
    style.textContent = PRINT_STYLES;
    document.head.append(style);
}

/* Settles once fonts, images and whatever draws late (a Mermaid diagram) are done, or refuses at the deadline. */
async function drawn(root: HTMLElement): Promise<void> {
    await document.fonts.ready;

    let lastChange = Date.now();
    const observer = new MutationObserver(() => {
        lastChange = Date.now();
    });

    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });

    try {
        const started = Date.now();

        while (Date.now() - started < READY_DEADLINE_MS) {
            const images = [...root.querySelectorAll('img')];

            // A lazy image outside the viewport never loads, and this root is outside it. Set once, since every set is a change the quiet wait sees.
            for (const image of images) {
                if (image.loading !== 'eager') {
                    image.loading = 'eager';
                }
            }

            // A component still loading draws nothing yet, which is no drawing to print.
            const drewSomething = [...root.children].some((child) => child.tagName !== 'STYLE');

            if (drewSomething && images.every((image) => image.complete) && Date.now() - lastChange >= QUIET_MS) {
                return;
            }

            await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
        }

        throw new RenderRefusal('timeout', 'What it draws did not finish drawing in time');
    } finally {
        observer.disconnect();
    }
}

async function renderNow(node: ReactNode, options: RenderOptions): Promise<Uint8Array> {
    const print = desktop()?.printToPdf;

    if (print === undefined) {
        throw new RenderRefusal('unavailable', 'Only the desktop app renders a PDF');
    }

    ensureStyles();

    const root = await new Promise<HTMLElement>((mounted) => {
        setJob({ node, theme: options.theme ?? currentTheme(), css: options.css, mounted });
    });

    try {
        await drawn(root);
        document.documentElement.classList.add(PRINTING_CLASS);

        return await print({
            pageSize: options.page?.size ?? 'A4',
            landscape: options.page?.landscape === true,
            margins: options.page?.margins ?? 'default'
        });
    } finally {
        document.documentElement.classList.remove(PRINTING_CLASS);
        setJob(null);
    }
}

function currentTheme(): 'light' | 'dark' {
    return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

/* Draws `node` in this window, as Ruimte draws it, and prints that alone to a PDF. One render at a time. */
export function renderPdf(node: ReactNode, options: RenderOptions): Promise<Uint8Array> {
    const run = queue.then(() => renderNow(node, options));

    queue = run.catch(() => undefined);

    return run;
}

type FileDocument = ComponentType<{ path: string; text: string }>;

let fileDocument: FileDocument | null = null;

/* Handed over from `files`, which draws a document as its node does and which this folder cannot import. */
export function provideFileDocument(component: FileDocument): void {
    fileDocument = component;
}

/* How `files` draws the document at `path`, or null for a file it has no document view of. */
export function fileDocumentOf(path: string, text: string): ReactNode | null {
    const Document = fileDocument;

    if (Document === null || !/\.(md|markdown|mdx)$/i.test(path)) {
        return null;
    }

    return createElement(Document, { path, text });
}
