import { createGestureGate, type GestureGate } from '@adecore/shell';
import { clipText } from '@ruimte/contracts';
import type { DialogQuestion } from './dialog-question';
import { isDutch } from './is-dutch';

/* As much of a guest's web contents as the questions use, so a test hands in a plainer one. */
interface QuestionedGuest {
    on(event: 'input-event', listener: (event: unknown, input: { type: string }) => void): unknown;
    on(event: 'will-prevent-unload', listener: (event: { preventDefault(): void }) => void): unknown;
}

interface AppLink {
    readonly url: string;

    /* The address of the frame that asked. */
    readonly from: string;
}

interface GuestQuestionsOptions<Guest> {
    isAgentControlled?(guest: Guest): boolean;

    /* Whether the person lets the page go, or null with nobody there to ask. Electron takes the answer only while its event runs, so this cannot wait. */
    askLeave(guest: Guest): boolean | null;

    askOpenApp(guest: Guest, link: AppLink): Promise<boolean>;
}

/*
 * Schemes no page may hand to the system, whatever the person answers: they read local files or run
 * something in place of opening an app, and a question does not show that.
 */
const REFUSED_SCHEMES: ReadonlySet<string> = new Set([
    'afp',
    'data',
    'disk',
    'disks',
    'file',
    'hcp',
    'ie.http',
    'javascript',
    'mk',
    'ms-help',
    'nntp',
    'res',
    'shell',
    'vbscript',
    'view-source',
    'vnd.ms.radio'
]);

/* A mouse button's release is left out: the press before it already counts, and it can come in after the answer. */
const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'rawKeyDown', 'keyDown', 'gestureTap']);

/* Whether an address belongs to another app: a scheme that is no web page and is not refused. */
export function isAppLink(url: string): boolean {
    const scheme = URL.parse(url)?.protocol.slice(0, -1);

    return scheme !== undefined && scheme !== 'http' && scheme !== 'https' && !REFUSED_SCHEMES.has(scheme);
}

/* What a page in a browser node may only do once the person said so: go away with what was filled in, and open another app. */
export class GuestQuestions<Guest extends QuestionedGuest> {
    private readonly gates = new WeakMap<Guest, GestureGate>();
    private readonly asking = new WeakSet<Guest>();

    /* What the person last said about leaving, which holds until they press something again. */
    private readonly leaving = new WeakMap<Guest, boolean>();

    private readonly options: GuestQuestionsOptions<Guest>;
    private readonly now: () => number;

    constructor(options: GuestQuestionsOptions<Guest>, now: () => number = Date.now) {
        this.options = options;
        this.now = now;
    }

    watch(guest: Guest): void {
        const gate = createGestureGate(this.now);
        this.gates.set(guest, gate);

        guest.on('input-event', (_event, input) => {
            if (this.options.isAgentControlled?.(guest)) {
                gate.consume();
                this.leaving.delete(guest);

                return;
            }

            gate.saw(input.type);

            if (PRESSES.has(input.type)) {
                this.leaving.delete(guest);
            }
        });

        // Unanswered, Electron keeps the page and drops the reload or the navigation without a word.
        guest.on('will-prevent-unload', (event) => {
            const pressed = gate.consume();

            // A synchronous question would stop the shell from handling revocation during an agent command.
            if (this.options.isAgentControlled?.(guest) || !this.mayLeave(guest)) {
                return;
            }

            // A link to another app asks this first too, and the click behind it is old by the time of the answer.
            if (pressed) {
                gate.saw('mouseUp');
            }

            event.preventDefault();
        });
    }

    /* The person sends the page somewhere from outside it, with the toolbar, a key or a swipe, which no input of the page tells. */
    driven(guest: Guest): void {
        this.leaving.delete(guest);
    }

    /* A page can try to leave without end and each question holds up the whole shell, so it gets one per press. */
    private mayLeave(guest: Guest): boolean {
        const said = this.leaving.get(guest);

        if (said !== undefined) {
            return said;
        }

        const answer = this.options.askLeave(guest);

        if (answer !== null) {
            this.leaving.set(guest, answer);
        }

        return answer === true;
    }

    /* One press lets a page ask once, so a script cannot open an app or stack up questions by itself. */
    async mayOpenApp(guest: Guest, link: AppLink): Promise<boolean> {
        if (!isAppLink(link.url) || this.asking.has(guest) || this.gates.get(guest)?.consume() !== true || this.options.isAgentControlled?.(guest)) {
            return false;
        }

        this.asking.add(guest);

        try {
            return (await this.options.askOpenApp(guest, link)) && !this.options.isAgentControlled?.(guest);
        } finally {
            this.asking.delete(guest);
        }
    }
}

export function leaveQuestion(language: string | undefined): DialogQuestion {
    const dutch = isDutch(language);

    return {
        type: 'question',
        buttons: dutch ? ['Verlaten', 'Blijven'] : ['Leave', 'Stay'],
        defaultId: 1,
        cancelId: 1,
        message: dutch ? 'Deze pagina verlaten?' : 'Leave this page?',
        detail: dutch ? 'Wat je hebt ingevuld, wordt misschien niet bewaard.' : 'What you filled in may not be saved.'
    };
}

const SHOWN_ADDRESS_CHARS = 300;

function shownAddress(url: string): string {
    return url.length > SHOWN_ADDRESS_CHARS ? `${clipText(url, SHOWN_ADDRESS_CHARS)}…` : url;
}

/* `app` is the app that opens the address as the system names it (`Mail.app` on macOS), or empty when it names none. */
export function openAppQuestion(language: string | undefined, app: string, link: AppLink): DialogQuestion {
    const dutch = isDutch(language);
    const site = URL.parse(link.from)?.host || (dutch ? 'Deze pagina' : 'This page');
    const name = app.replace(/\.app$/, '') || (dutch ? 'een andere app' : 'another app');

    return {
        type: 'question',
        buttons: dutch ? ['Openen', 'Annuleren'] : ['Open', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: dutch ? `Deze link openen in ${name}?` : `Open this link in ${name}?`,
        detail: `${dutch ? `${site} wil dit openen:` : `${site} wants to open this:`}\n${shownAddress(link.url)}`
    };
}
