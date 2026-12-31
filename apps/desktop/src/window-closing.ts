import type { CloseAnswer } from '@ruimte/desktop-bridge';

/* How long a window waits for its page to answer or to ask the person; the page gives its saves less than that. */
const PAGE_WAIT_MS = 10_000;

/* How often one quit asks the same window, which takes its yes back when it gets new text. After that the app stays open. */
const ASKS_PER_WINDOW = 5;

interface WindowClosingOptions {
    /* Tells the page of a window to save what it holds and to answer whether it may go. */
    tell(windowId: number): void;

    /* Brings a window to the front, whose page asks the person something. */
    show(windowId: number): void;

    /* Tells the page of a window that no close it agreed to goes on. */
    stays(windowId: number): void;

    /* Runs once after `ms`; answers how to call it off. */
    later(run: () => void, ms: number): () => void;
}

interface Asking {
    readonly answer: Promise<boolean>;

    /* The page asks the person, who may take their time. */
    wait(): void;

    settle(closes: boolean): void;
}

/* What one `settle` lets close. Once it ended it lets nothing close any more, whatever a window still answers. */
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
    /* The one that holds now. There is never a second: a newer request ends it, and only the shell takes over from the shell. */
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
        this.gaveUp(windowId);
    }

    /* The page that asked does not go on. That ends only what it asked for itself, never a quit or what another page asked. */
    gaveUp(windowId: number): void {
        if (this.approval?.asker === windowId) {
            this.calledOff();
        }
    }

    /* The app or a window stays open after all, so the next close asks again. */
    calledOff(windowId?: number): void {
        if (windowId === undefined) {
            this.endApproval();
            this.free.clear();
            this.ready.forEach((id) => this.options.stays(id));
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
     * With an `asker`, the window whose page wants to know, the answer holds only while that page is there. `first`
     * runs before the windows are asked, and false from it keeps them open.
     */
    async settle(windowIds: () => readonly number[], asker: number | null = null, first?: () => Promise<boolean>): Promise<boolean> {
        // Before anything is waited for, since the page can go or a quit can start meanwhile.
        const approval = this.approve(asker);

        if (approval === null) {
            return false;
        }

        let closes = false;

        try {
            closes = (first === undefined || (await first())) && (await this.askAll(windowIds, approval));
        } finally {
            if (!closes && !approval.ended) {
                this.calledOff();
            }
        }

        return closes;
    }

    /* Null for a page that asks while the shell already closes the windows. */
    private approve(asker: number | null): Approval | null {
        if (this.approval?.asker === null) {
            return asker === null ? this.approval : null;
        }

        // The windows that said yes are not asked twice; they answer to the new one from here.
        this.endApproval();
        this.approval = { asker, ended: false };

        return this.approval;
    }

    private endApproval(): void {
        if (this.approval !== null) {
            this.approval.ended = true;
            this.approval = null;
        }
    }

    private async askAll(windowIds: () => readonly number[], approval: Approval): Promise<boolean> {
        if (approval.ended) {
            return false;
        }

        const asked = new Map<number, number>();
        // Looked up again each time, since a window can open, come back from a reload or take its yes back while another one answers.
        const next = (): number | undefined => windowIds().find((windowId) => this.ready.has(windowId) && !this.free.has(windowId));

        for (let windowId = next(); windowId !== undefined; windowId = next()) {
            const times = (asked.get(windowId) ?? 0) + 1;

            // Two windows somebody types in by turns would take back each other's end for good.
            if (times > ASKS_PER_WINDOW) {
                return false;
            }

            asked.set(windowId, times);

            const closes = await this.ask(windowId);

            if (!closes || approval.ended) {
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
