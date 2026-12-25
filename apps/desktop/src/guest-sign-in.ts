import type { BrowserSignInAnswer, BrowserSignInRequest } from '@ruimte/desktop-bridge';

interface Navigation {
    readonly url: string;
    readonly isMainFrame: boolean;
    readonly isSameDocument: boolean;
}

/* As much of a guest's web contents as a sign-in uses, so a test hands in a plainer one. */
export interface SignInGuest {
    on(event: 'did-start-navigation' | 'did-redirect-navigation', listener: (details: Navigation) => void): unknown;
    on(event: 'did-stop-loading' | 'destroyed', listener: () => void): unknown;
}

/* What the server asked, as Electron's `login` event tells it. */
interface Challenge {
    readonly url: string;
    readonly isMainFrame: boolean;
    readonly isProxy: boolean;
}

type Credentials = NonNullable<BrowserSignInAnswer['credentials']>;
type Reply = (username?: string, password?: string) => void;

interface Question {
    readonly id: number;
    readonly origin: string;
    readonly reply: Reply;
}

/*
 * The name and password a server asks for before it shows a page. The question goes to the window of the
 * guest and what a person fills in goes straight to Chromium, which remembers it until the app quits.
 * Only the page itself asks, never an image or a frame in it: the window could not show who is asking.
 */
export class GuestSignIns<Guest extends SignInGuest> {
    private readonly heading = new WeakMap<Guest, string>();
    private readonly questions = new Map<Guest, Question>();

    /* The server that last got an answer in this navigation. Chromium counts the attempts of a navigation over its redirects, so its own flag also calls the first question of the next server a retry. */
    private readonly answered = new WeakMap<Guest, string>();

    private readonly tell: (guest: Guest, request: BrowserSignInRequest | null) => void;
    private lastId = 0;

    /* `tell` gets null once there is nothing left to answer. */
    constructor(tell: (guest: Guest, request: BrowserSignInRequest | null) => void) {
        this.tell = tell;
    }

    watch(guest: Guest): void {
        guest.on('did-start-navigation', (details) => {
            if (details.isMainFrame && !details.isSameDocument) {
                this.settle(guest);
                this.answered.delete(guest);
                this.heading.set(guest, details.url);
            }
        });
        guest.on('did-redirect-navigation', (details) => {
            if (details.isMainFrame) {
                this.heading.set(guest, details.url);
            }
        });
        guest.on('did-stop-loading', () => {
            this.settle(guest);
            this.heading.delete(guest);
        });
        guest.on('destroyed', () => this.settle(guest));
    }

    /* Whether the question goes to a person. False leaves it to Electron, which shows the server's own refusal. */
    ask(guest: Guest, challenge: Challenge, reply: Reply): boolean {
        const url = URL.parse(challenge.url);

        if (challenge.isProxy || !challenge.isMainFrame || url === null || url.host !== URL.parse(this.heading.get(guest) ?? '')?.host) {
            return false;
        }

        this.settle(guest);
        this.lastId += 1;
        this.questions.set(guest, { id: this.lastId, origin: url.origin, reply });
        this.tell(guest, { id: this.lastId, origin: url.origin, again: this.answered.get(guest) === url.origin });

        return true;
    }

    /* `id` keeps an answer from a server that asked after the one it was typed for. */
    answer(guest: Guest, id: number, credentials: Credentials | null): void {
        if (this.questions.get(guest)?.id === id) {
            this.settle(guest, credentials);
        }
    }

    private settle(guest: Guest, credentials: Credentials | null = null): void {
        const question = this.questions.get(guest);

        if (question === undefined) {
            return;
        }

        this.questions.delete(guest);
        this.tell(guest, null);

        if (credentials === null) {
            question.reply();
        } else {
            this.answered.set(guest, question.origin);
            question.reply(credentials.username, credentials.password);
        }
    }
}

export function parseSignInAnswer(value: unknown): BrowserSignInAnswer | null {
    if (typeof value !== 'object' || value === null) {
        return null;
    }

    const { webContentsId, id, credentials } = value as Partial<BrowserSignInAnswer>;

    if (typeof webContentsId !== 'number' || typeof id !== 'number' || credentials === undefined) {
        return null;
    }

    if (credentials !== null && (typeof credentials.username !== 'string' || typeof credentials.password !== 'string')) {
        return null;
    }

    return { webContentsId, id, credentials };
}
