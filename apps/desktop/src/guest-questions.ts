import { createGestureGate, type GestureGate } from '@adecore/shell';
import { clipText } from '@ruimte/contracts';

/* As much of a guest's web contents as the questions use, so a test hands in a plainer one. */
export interface QuestionedGuest {
    on(event: 'input-event', listener: (event: unknown, input: { type: string }) => void): unknown;
    on(event: 'will-prevent-unload', listener: (event: { preventDefault(): void }) => void): unknown;
}

interface AppLink {
    readonly url: string;

    /* The address of the frame that asked. */
    readonly from: string;
}

interface GuestQuestionsOptions<Guest> {
    /* Whether the person lets the page go. Electron takes the answer only while its event runs, so this cannot wait. */
    askLeave(guest: Guest): boolean;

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

/* Whether an address belongs to another app: a scheme that is no web page and is not refused. */
export function isAppLink(url: string): boolean {
    const scheme = URL.parse(url)?.protocol.slice(0, -1);

    return scheme !== undefined && scheme !== 'http' && scheme !== 'https' && !REFUSED_SCHEMES.has(scheme);
}

/* What a page in a browser node may only do once the person said so: go away with what was filled in, and open another app. */
export class GuestQuestions<Guest extends QuestionedGuest> {
    private readonly gates = new WeakMap<Guest, GestureGate>();
    private readonly asking = new WeakSet<Guest>();
    private readonly options: GuestQuestionsOptions<Guest>;
    private readonly now: () => number;

    constructor(options: GuestQuestionsOptions<Guest>, now: () => number = Date.now) {
        this.options = options;
        this.now = now;
    }

    watch(guest: Guest): void {
        const gate = createGestureGate(this.now);
        this.gates.set(guest, gate);
        guest.on('input-event', (_event, input) => gate.saw(input.type));

        // Unanswered, Electron keeps the page and drops the reload or the navigation without a word.
        guest.on('will-prevent-unload', (event) => {
            const pressed = gate.consume();

            if (!this.options.askLeave(guest)) {
                return;
            }

            // A link to another app asks this first too, and the click behind it is old by the time of the answer.
            if (pressed) {
                gate.saw('mouseUp');
            }

            event.preventDefault();
        });
    }

    /* One press lets a page ask once, so a script cannot open an app or stack up questions by itself. */
    async mayOpenApp(guest: Guest, link: AppLink): Promise<boolean> {
        if (!isAppLink(link.url) || this.asking.has(guest) || this.gates.get(guest)?.consume() !== true) {
            return false;
        }

        this.asking.add(guest);

        try {
            return await this.options.askOpenApp(guest, link);
        } finally {
            this.asking.delete(guest);
        }
    }
}

interface GuestQuestion {
    type: 'question';
    /* The first button is the yes. */
    buttons: string[];
    defaultId: number;
    cancelId: number;
    message: string;
    detail: string;
}

export function leaveQuestion(language: string | undefined): GuestQuestion {
    const dutch = language?.split('-')[0] === 'nl';

    return {
        type: 'question',
        buttons: dutch ? ['Verlaten', 'Blijven'] : ['Leave', 'Stay'],
        defaultId: 1,
        cancelId: 1,
        message: dutch ? 'Deze pagina verlaten?' : 'Leave this page?',
        detail: dutch ? 'Wat je hebt ingevuld, wordt misschien niet bewaard.' : 'What you filled in may not be saved.'
    };
}

/* `app` is the app that opens the address as the system names it (`Mail.app` on macOS), or empty when it names none. */
export function openAppQuestion(language: string | undefined, app: string, link: AppLink): GuestQuestion {
    const dutch = language?.split('-')[0] === 'nl';
    const site = URL.parse(link.from)?.host || (dutch ? 'Deze pagina' : 'This page');
    const name = app.replace(/\.app$/, '') || (dutch ? 'een andere app' : 'another app');

    return {
        type: 'question',
        buttons: dutch ? ['Openen', 'Annuleren'] : ['Open', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        message: dutch ? `Deze link openen in ${name}?` : `Open this link in ${name}?`,
        detail: `${dutch ? `${site} wil dit openen:` : `${site} wants to open this:`}\n${clipText(link.url, 300)}`
    };
}
