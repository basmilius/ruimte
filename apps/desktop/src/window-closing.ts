import type { CloseAnswer } from '@ruimte/desktop-bridge';

/* How long a window waits for its page to answer or to ask the person; the page gives its saves less than that. */
const PAGE_WAIT_MS = 10_000;

interface WindowClosingOptions {
    /* Tells the page of a window to save what it holds and to answer whether it may go. */
    tell(windowId: number): void;

    /* Brings a window to the front, whose page asks the person something. */
    show(windowId: number): void;

    /* Runs once after `ms`; answers how to call it off. */
    later(run: () => void, ms: number): () => void;
}

interface Asking {
    readonly answer: Promise<boolean>;

    /* The page asks the person, who may take their time. */
    wait(): void;

    settle(closes: boolean): void;
}

/* What one `settle` lets close. */
interface Approval {
    /* The window whose page asked and still has to act on the answer; null when the shell closes the windows itself. */
    readonly asker: number | null;
    ended: boolean;
}

/*
 * Has the page of a window save before the window closes. Electron waits for nothing in a page that
 * unloads, so the close is held back until the page answered, and a quit asks every window before it closes one.
 */
export class WindowClosing {
    private readonly options: WindowClosingOptions;
    /* The windows whose page answers. One that is still loading or that crashed has nothing to save. */
    private readonly ready = new Set<number>();
    private readonly asking = new Map<number, Asking>();
    /* The windows that may close without being asked again. */
    private readonly free = new Set<number>();
    /* The last one asked for. A quit takes over from a page that asked, whose window then closes without ending it. */
    private approval: Approval | null = null;

    constructor(options: WindowClosingOptions) {
        this.options = options;
    }

    take(windowId: number, answer: CloseAnswer): void {
        const asking = this.asking.get(windowId);

        switch (answer) {
            case 'ready':
                this.ready.add(windowId);
                // Also what a page says that let its window close and got new text since.
                this.free.delete(windowId);
                break;
            case 'asking':
                asking?.wait();
                this.options.show(windowId);
                break;
            case 'close':
            case 'stay':
                asking?.settle(answer === 'close');
                break;
        }
    }

    /* The page went, by a reload or a crash or with its window, and took what it held along. */
    drop(windowId: number): void {
        this.ready.delete(windowId);
        this.free.delete(windowId);
        this.asking.get(windowId)?.settle(true);

        if (this.approval?.asker === windowId) {
            this.approval.ended = true;
            this.calledOff();
        }
    }

    /* The app or a window stays open after all, so the next close asks again. */
    calledOff(windowId?: number): void {
        if (windowId === undefined) {
            this.approval = null;
            this.free.clear();
        } else {
            this.free.delete(windowId);
        }
    }

    /* Whether a window may close at once. When it may not, `close` runs once its page said yes. */
    mayClose(windowId: number, close: () => unknown): boolean {
        if (this.free.has(windowId) || !this.ready.has(windowId)) {
            return true;
        }

        // The first close that was held back closes the window; a quit that asks too closes it by itself.
        void this.ask(windowId).then((closes) => {
            if (closes) {
                this.free.add(windowId);
                close();
            }
        });

        return false;
    }

    /*
     * Whether a quit may close all these windows. One at a time, so a person who stays gets no question of the next.
     * With an `asker`, the window whose page wants to know, the answer holds only while that page is there.
     */
    async settle(windowIds: readonly number[], asker: number | null = null): Promise<boolean> {
        // The page can go while a recording is settled, before this runs.
        if (asker !== null && !this.ready.has(asker)) {
            return false;
        }

        const approval: Approval = { asker, ended: false };
        this.approval = approval;

        const next = (): number | undefined => windowIds.find((windowId) => this.ready.has(windowId) && !this.free.has(windowId));

        // From the first one again every time, since a window can take its yes back while another one is asked.
        for (let windowId = next(); windowId !== undefined; windowId = next()) {
            const closes = await this.ask(windowId);

            if (approval.ended) {
                return false;
            }

            if (!closes) {
                this.calledOff();

                return false;
            }

            this.free.add(windowId);
        }

        return true;
    }

    private ask(windowId: number): Promise<boolean> {
        const running = this.asking.get(windowId);

        if (running !== undefined) {
            return running.answer;
        }

        let resolve: (closes: boolean) => void = () => undefined;

        const answer = new Promise<boolean>((done) => {
            resolve = done;
        });

        const settle = (closes: boolean): void => {
            cancel();
            this.asking.delete(windowId);
            resolve(closes);
        };

        // A page that hangs would keep its window open for good.
        const cancel = this.options.later(() => settle(true), PAGE_WAIT_MS);
        this.asking.set(windowId, { answer, wait: cancel, settle });
        this.options.tell(windowId);

        return answer;
    }
}
