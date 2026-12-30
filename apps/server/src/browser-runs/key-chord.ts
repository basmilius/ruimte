import { StepProblem, type PageInput } from './page-driver.ts';

type KeyInput = Extract<PageInput, { kind: 'key' }>;

const MODIFIERS: Readonly<Record<string, { bit: number; key: string; code: string }>> = {
    alt: { bit: 1, key: 'Alt', code: 'AltLeft' },
    option: { bit: 1, key: 'Alt', code: 'AltLeft' },
    control: { bit: 2, key: 'Control', code: 'ControlLeft' },
    ctrl: { bit: 2, key: 'Control', code: 'ControlLeft' },
    meta: { bit: 4, key: 'Meta', code: 'MetaLeft' },
    cmd: { bit: 4, key: 'Meta', code: 'MetaLeft' },
    command: { bit: 4, key: 'Meta', code: 'MetaLeft' },
    shift: { bit: 8, key: 'Shift', code: 'ShiftLeft' }
};

const NAMED = [
    'Enter',
    'Tab',
    'Escape',
    'Backspace',
    'Delete',
    'Home',
    'End',
    'PageUp',
    'PageDown',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'Insert'
];
const ALIASES: Readonly<Record<string, string>> = { return: 'Enter', esc: 'Escape', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

const PUNCTUATION: Readonly<Record<string, string>> = {
    ';': 'Semicolon',
    '=': 'Equal',
    ',': 'Comma',
    '-': 'Minus',
    '.': 'Period',
    '/': 'Slash',
    '`': 'Backquote',
    '[': 'BracketLeft',
    '\\': 'Backslash',
    ']': 'BracketRight',
    "'": 'Quote'
};

const SHIFT = 8;

function keyOf(name: string, modifiers: number): Pick<KeyInput, 'key' | 'code' | 'text'> | null {
    const low = name.toLowerCase();
    if (low === 'space' || name === ' ') {
        return { key: ' ', code: 'Space', text: ' ' };
    }
    const named = ALIASES[low] ?? NAMED.find((candidate) => candidate.toLowerCase() === low);
    if (named !== undefined) {
        return { key: named, code: named };
    }
    if (/^f([1-9]|1\d|2[0-4])$/.test(low)) {
        return { key: low.toUpperCase(), code: low.toUpperCase() };
    }
    if ([...name].length !== 1) {
        return null;
    }
    const key = (modifiers & SHIFT) !== 0 ? name.toUpperCase() : name;
    const code = /[a-z]/i.test(name) ? `Key${name.toUpperCase()}` : /\d/.test(name) ? `Digit${name}` : (PUNCTUATION[name] ?? '');
    return { key, code, text: key };
}

/* The keys a chord such as `Control+Shift+K` presses, in order down and in reverse up. */
export function keyChord(chord: string): KeyInput[] {
    // A plus at the end is the key itself, as in `Control++`.
    const parts = chord.endsWith('+') ? [...chord.slice(0, -1).split('+').filter(Boolean), '+'] : chord.split('+');
    const last = parts.pop()!;
    const held = parts.map((part) => MODIFIERS[part.trim().toLowerCase()]);
    const modifiers = held.reduce((bits, modifier) => bits | (modifier?.bit ?? 0), 0);
    const key = keyOf(last === ' ' ? last : last.trim(), modifiers);
    if (key === null || held.some((modifier) => modifier === undefined)) {
        throw new StepProblem(
            'bad-key',
            `${chord} is no key; use a character, ${NAMED.join(', ')}, Space or F1 to F24, with Control, Alt, Shift or Meta and a plus before it`
        );
    }
    const downs: KeyInput[] = [];
    let bits = 0;
    for (const modifier of held) {
        bits |= modifier!.bit;
        downs.push({ kind: 'key', phase: 'down', key: modifier!.key, code: modifier!.code, modifiers: bits });
    }
    const ups: KeyInput[] = [{ kind: 'key', phase: 'up', key: key.key, code: key.code, modifiers }];
    for (const modifier of held.toReversed()) {
        bits &= ~modifier!.bit;
        ups.push({ kind: 'key', phase: 'up', key: modifier!.key, code: modifier!.code, modifiers: bits });
    }
    return [...downs, { kind: 'key', phase: 'down', ...key, modifiers }, ...ups];
}
