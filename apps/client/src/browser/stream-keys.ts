import { isLeaveNodeShortcut } from '@/surface/terminal-keymap';

/* What copies, undoes or moves the caret with the command key, by the place of the key. */
const EDITING_KEYS = /^(Key[ACVXYZ]|Arrow\w+|Backspace|Delete|Home|End)$/;

/*
 * Who a key pressed on a streamed page is for: the page, the window, or the page unless the window takes it.
 * Nobody here knows whether the page has a use for Escape, so it is the page's as it is a terminal's, and the
 * same shortcut leaves both.
 */
export function streamKeyFor(event: KeyboardEvent, apple: boolean): 'page' | 'window' | 'offered' {
    if (event.key === 'Escape') {
        return isLeaveNodeShortcut(event, apple) ? 'window' : 'page';
    }

    // AltGr types a character, and Windows reports it as Ctrl and Alt.
    if ((!event.metaKey && !event.ctrlKey) || event.getModifierState('AltGraph')) {
        return 'page';
    }

    // The letter goes before its place, so AZERTY and Dvorak name the right key.
    const name = /^[a-z]$/i.test(event.key) ? `Key${event.key.toUpperCase()}` : event.code;

    return !event.altKey && EDITING_KEYS.test(name) ? 'page' : 'offered';
}

/*
 * Runs `press` for a key no shortcut of the window took. Call it while the key is still on its way there: a listener
 * added then hears it after every other one.
 */
export function unlessWindowTakes(event: KeyboardEvent, press: (event: KeyboardEvent) => void): void {
    const settle = (heard: KeyboardEvent): void => {
        if (heard === event && !event.defaultPrevented) {
            press(event);
        }
    };

    window.addEventListener('keydown', settle, { once: true });
}
