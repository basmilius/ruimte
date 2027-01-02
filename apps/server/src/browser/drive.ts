import type { BrowserDriveAction, BrowserInfo, BrowserPageState, PageErrors } from '@ruimte/contracts';
import { writeShot } from '../shots.ts';
import type { BrowserManager } from './manager.ts';
import type { BrowserPages } from './pages.ts';

export interface DriveOutcome {
    /* Where the page stands afterwards, null when whoever holds it answered without a state. */
    state: BrowserPageState | null;
    image?: Uint8Array;
    /* What a text ask read off the page. */
    text?: string;
    /* What the page put on its console, beside its text. */
    pageErrors?: PageErrors;
    /* Why it did not happen, in the browser's own words. */
    error?: string;
}

/* A page as an agent reads it: where it is now and what it says, null text when it could not be read. */
export interface PageReading {
    url: string;
    text: string | null;
    /* Null when whoever draws the page keeps none, as a client from before them. */
    pageErrors: PageErrors | null;
}

export interface ShotOutcome {
    /* Where the png was written, null when the page is open but could not be photographed. */
    path: string | null;
    state: BrowserPageState | null;
    error?: string;
}

/* What a client is told about a page, out of what this machine knows of the one it runs itself. */
function pageState(info: BrowserInfo): BrowserPageState {
    return {
        browserId: info.browserId,
        url: info.url,
        title: info.title,
        loading: info.loading,
        canGoBack: info.canGoBack,
        canGoForward: info.canGoForward,
        error: info.error,
        ...(info.pageErrors === undefined ? {} : { pageErrors: info.pageErrors })
    };
}

/*
 * The one door a tool drives a page through, whichever of the two kinds of page a node turns out to
 * be: one this machine runs itself (a station or a phone attached to it) or one a client holds in a
 * <webview> of its own. A machine that runs the page answers straight away; otherwise the clients
 * holding it are asked. Nobody holding it is not a failure, it is a null, and the tool says so.
 */
export class BrowserDriver {
    private readonly home: string;
    private readonly manager: Pick<BrowserManager, 'drive' | 'capture' | 'text' | 'pageErrors'>;
    private readonly pages: Pick<BrowserPages, 'drive' | 'state'>;

    constructor(home: string, manager: Pick<BrowserManager, 'drive' | 'capture' | 'text' | 'pageErrors'>, pages: Pick<BrowserPages, 'drive' | 'state'>) {
        this.home = home;
        this.manager = manager;
        this.pages = pages;
    }

    async drive(browserId: string, action: BrowserDriveAction): Promise<DriveOutcome | null> {
        const info = await this.manager.drive(browserId, action);
        if (info) {
            return { state: pageState(info) };
        }
        /* Asking for the stand of a page needs nobody woken: a client that holds one reports every
           change of it, so what it last said is what it would answer with. */
        if (action.kind === 'state') {
            const held = this.pages.state(browserId);
            return held === null ? null : { state: held };
        }
        return this.pages.drive(browserId, action);
    }

    /* What the page says and what went wrong in it wherever it is open, and the address it is at now; null when nobody has it open. */
    async read(browserId: string): Promise<PageReading | null> {
        const own = await this.manager.drive(browserId, { kind: 'state' });
        if (own !== null) {
            return { url: own.url, text: await this.manager.text(browserId), pageErrors: this.manager.pageErrors(browserId) };
        }
        const outcome = await this.pages.drive(browserId, { kind: 'text' });
        if (outcome === null) {
            return null;
        }
        return { url: outcome.state?.url ?? '', text: outcome.text?.trim() ?? null, pageErrors: outcome.pageErrors ?? null };
    }

    /* The path of a png of that page, written under the machine's own folder; null when nobody has the page open. */
    async shot(browserId: string): Promise<ShotOutcome | null> {
        const own = await this.manager.capture(browserId);
        if (own !== null) {
            const info = await this.manager.drive(browserId, { kind: 'state' });
            return { path: await writeShot(this.home, browserId, own), state: info === null ? null : pageState(info) };
        }
        const outcome = await this.pages.drive(browserId, { kind: 'shot' });
        if (outcome === null) {
            return null;
        }
        if (!outcome.image) {
            return { path: null, state: outcome.state, error: outcome.error ?? 'The page could not be photographed' };
        }
        return { path: await writeShot(this.home, browserId, outcome.image), state: outcome.state };
    }
}
