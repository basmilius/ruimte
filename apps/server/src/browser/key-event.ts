import type { BrowserInput } from '@ruimte/contracts';

type KeyInput = Extract<BrowserInput, { kind: 'key' }>;

const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

const NAMED_KEYS: Readonly<Record<string, number>> = {
    Backspace: 8,
    Tab: 9,
    Clear: 12,
    Enter: 13,
    Shift: 16,
    Control: 17,
    Alt: 18,
    Pause: 19,
    CapsLock: 20,
    Escape: 27,
    ' ': 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Insert: 45,
    Delete: 46,
    Meta: 91,
    ContextMenu: 93,
    NumLock: 144,
    ScrollLock: 145
};

const PLACES: Readonly<Record<string, number>> = {
    NumpadMultiply: 106,
    NumpadAdd: 107,
    NumpadSubtract: 109,
    NumpadDecimal: 110,
    NumpadDivide: 111,
    Semicolon: 186,
    Equal: 187,
    Comma: 188,
    Minus: 189,
    Period: 190,
    Slash: 191,
    Backquote: 192,
    BracketLeft: 219,
    Backslash: 220,
    BracketRight: 221,
    Quote: 222
};

/* The Windows virtual key code, which Chrome picks what a key does by. Undefined for a key without one. */
function virtualKeyCode({ key, code }: Pick<KeyInput, 'key' | 'code'>): number | undefined {
    const functionKey = /^F([1-9]|1\d|2[0-4])$/.exec(key);

    if (functionKey !== null) {
        return 111 + Number(functionKey[1]);
    }

    // The letter a layout types goes before the place of the key, and a letter such as å has only its place.
    const letter = /^[a-z]$/i.test(key) ? key : /^Key([A-Z])$/.exec(code)?.[1];

    if (letter !== undefined) {
        return letter.toUpperCase().charCodeAt(0);
    }

    const digit = /^(Digit|Numpad)(\d)$/.exec(code);

    // Without Num Lock a digit of the keypad is a named key such as Home.
    return NAMED_KEYS[key] ?? (digit !== null ? (digit[1] === 'Digit' ? 48 : 96) + Number(digit[2]) : PLACES[code]);
}

/*
 * The edit a chord asks for. Chrome on macOS leaves these to the menu, which a page without a window lacks, and
 * the person's computer may have another command key than this machine.
 */
export function editCommand(key: string, modifiers: number): string | null {
    const command = modifiers & ~SHIFT;

    if (command !== CTRL && command !== META) {
        return null;
    }

    const shift = (modifiers & SHIFT) !== 0;

    switch (key.toLowerCase()) {
        case 'a':
            return shift ? null : 'selectAll';
        case 'z':
            return shift ? 'redo' : 'undo';
        case 'y':
            return command === CTRL && !shift ? 'redo' : null;
        default:
            return null;
    }
}

/* The `Input.dispatchKeyEvent` parameters of a key a person pressed on the picture of a page. */
export function keyEventOf({ phase, key, code, text, modifiers = 0 }: KeyInput): Record<string, unknown> {
    const windowsVirtualKeyCode = virtualKeyCode({ key, code });
    const event = { key, code, modifiers, ...(windowsVirtualKeyCode === undefined ? {} : { windowsVirtualKeyCode }) };

    if (phase === 'up') {
        return { type: 'keyUp', ...event };
    }

    // Ctrl with Alt is AltGr, which types.
    const chord = (modifiers & META) !== 0 || (modifiers & (CTRL | ALT)) === CTRL;
    const typed = chord ? undefined : key === 'Enter' ? '\r' : text;
    const command = editCommand(key, modifiers);

    return {
        type: typed === undefined ? 'rawKeyDown' : 'keyDown',
        ...event,
        ...(typed === undefined ? {} : { text: typed }),
        ...(command === null ? {} : { commands: [command] })
    };
}
