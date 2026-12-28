import { CodedError } from '@adecore/agents';
import type { BrowserControlEvent, BrowserControlTarget, BrowserDriveAction, BrowserInfo, BrowserPageState, PageErrors } from '@ruimte/contracts';
import { writeShot } from '../shots.ts';
import type { BrowserControlChannel } from './control-channel.ts';
import type { BrowserControl, BrowserControlRecipient } from './control.ts';
import type { BrowserManager } from './manager.ts';
import type { BrowserPages } from './pages.ts';

export type { BrowserDriveCommand, BrowserReservation } from './control-channel.ts';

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
 * Agent commands use the verified recipient of an approved project target. The legacy routes exist
 * only when this driver has no control service.
 */
export class BrowserDriver {
    private readonly home: string;
    private readonly manager: Pick<BrowserManager, 'drive' | 'capture' | 'text' | 'pageErrors'>;
    private readonly pages: Pick<BrowserPages, 'drive' | 'state'>;
    private readonly control?: BrowserControl;
    private readonly channel?: BrowserControlChannel;

    constructor(
        home: string,
        manager: Pick<BrowserManager, 'drive' | 'capture' | 'text' | 'pageErrors'>,
        pages: Pick<BrowserPages, 'drive' | 'state'>,
        control?: BrowserControl,
        channel?: BrowserControlChannel
    ) {
        this.home = home;
        this.manager = manager;
        this.pages = pages;
        this.control = control;
        this.channel = channel;
    }

    reserve(
        target: BrowserControlTarget,
        agentName: string,
        callbacks?: { expectedGeneration?: string; onEvent?: (event: BrowserControlEvent) => void; onClose?: () => void }
    ) {
        if (!this.channel) {
            throw new CodedError('browser-control-unavailable', 'Browser control is unavailable');
        }
        return this.channel.reserve(target, agentName, callbacks);
    }

    async driveControlled(target: BrowserControlTarget, action: BrowserDriveAction, expected?: BrowserControlRecipient): Promise<DriveOutcome | null> {
        const recipient = await this.control?.recipient(target);
        if (!recipient || (expected && recipient !== expected) || !this.control?.isCurrent(recipient)) {
            return null;
        }
        if (action.kind === 'state') {
            return { state: this.pages.state(target.id, recipient) };
        }
        const release = this.control.acquire(recipient);
        if (!release) {
            throw new CodedError('browser-control-busy', 'This browser page is in use');
        }
        try {
            const outcome = await this.pages.drive(target.id, action, recipient);
            return (await this.control.recipient(target)) === recipient && this.control.isCurrent(recipient) ? outcome : null;
        } finally {
            release();
        }
    }

    async drive(browserId: string, action: BrowserDriveAction): Promise<DriveOutcome | null> {
        if (this.control) {
            return null;
        }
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
        if (this.control) {
            return null;
        }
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
        if (this.control) {
            return null;
        }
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
