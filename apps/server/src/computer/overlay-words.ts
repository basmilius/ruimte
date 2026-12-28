/*
 * What the helper's menu bar item and its menu say, in the languages the interface has, written to
 * `overlay.json` (`OverlayConfig.swift` holds the keys and the English it falls back to). The cursor
 * itself carries no words. `presence` holds the labels the daemon sends itself, since only it knows
 * the app a card is about.
 */
interface OverlayWords {
    language: 'en' | 'nl';
    menuTitle: string;
    pause: string;
    resume: string;
    takeOver: string;
    stop: string;
    pauseAll: string;
    resumeAll: string;
    stopAll: string;
    // The row of an agent that came without a name.
    agent: string;
    // While the agent works behind the person's work; `{app}` is the app it works in.
    backgroundMenuTitle: string;
    // `{target}` is the element or app an action is aimed at; the helper drops it when there is none.
    steps: Record<string, string>;
}

export interface PresenceWords {
    permission: (app: string) => string;
    agentError: string;
}

const ENGLISH: OverlayWords = {
    language: 'en',
    menuTitle: 'Ruimte is using this Mac',
    pause: 'Pause',
    resume: 'Resume',
    takeOver: 'Take over',
    stop: 'Stop session',
    pauseAll: 'Pause all',
    resumeAll: 'Resume all',
    stopAll: 'Stop all',
    agent: 'Agent',
    backgroundMenuTitle: 'Ruimte is using {app} in the background',
    steps: {
        idle: 'Ready',
        move: 'Moving to {target}',
        hover: 'Pointing at {target}',
        click: 'Clicking {target}',
        drag: 'Dragging {target}',
        type: 'Typing in {target}',
        scroll: 'Scrolling {target}',
        look: 'Looking at {target}',
        think: 'Deciding what to do next',
        waiting: 'Needs you',
        permission: 'Waiting for permission',
        error: 'Something went wrong',
        done: 'Done',
        takeover: 'You have control',
        paused: 'Paused'
    }
};

const DUTCH: OverlayWords = {
    language: 'nl',
    menuTitle: 'Ruimte bedient deze Mac',
    pause: 'Pauzeren',
    resume: 'Hervatten',
    takeOver: 'Overnemen',
    stop: 'Sessie stoppen',
    pauseAll: 'Alles pauzeren',
    resumeAll: 'Alles hervatten',
    stopAll: 'Alles stoppen',
    agent: 'Agent',
    backgroundMenuTitle: 'Ruimte gebruikt {app} op de achtergrond',
    steps: {
        idle: 'Gereed',
        move: 'Gaat naar {target}',
        hover: 'Wijst {target} aan',
        click: 'Klikt op {target}',
        drag: 'Sleept {target}',
        type: 'Typt in {target}',
        scroll: 'Scrollt in {target}',
        look: 'Bekijkt {target}',
        think: 'Bedenkt de volgende stap',
        waiting: 'Wacht op jou',
        permission: 'Wacht op toestemming',
        error: 'Er ging iets mis',
        done: 'Klaar',
        takeover: 'Jij hebt de controle',
        paused: 'Gepauzeerd'
    }
};

const PRESENCE: Record<string, PresenceWords> = {
    en: { permission: (app) => `Waiting for permission for ${app}`, agentError: 'The agent stopped with an error' },
    nl: { permission: (app) => `Wacht op toestemming voor ${app}`, agentError: 'De agent stopte met een fout' }
};

const OVERLAY: Record<string, OverlayWords> = { en: ENGLISH, nl: DUTCH };

/* The language of a tag such as `nl-NL`, or English for one the interface does not have. */
function languageOf(language: string | undefined): string {
    const base = (language ?? 'en').toLowerCase().split(/[-_]/)[0] ?? 'en';

    return Object.hasOwn(OVERLAY, base) ? base : 'en';
}

export function overlayWords(language: string | undefined): OverlayWords {
    return OVERLAY[languageOf(language)]!;
}

export function presenceWords(language: string | undefined): PresenceWords {
    return PRESENCE[languageOf(language)]!;
}
