import { editCommand } from '../../browser/key-event.ts';
import { StepProblem, type PageInput } from '../page-driver.ts';

type KeyInput = Extract<PageInput, { kind: 'key' }>;

const CTRL = 2;
const META = 4;

/* WebDriver writes a key that types nothing as a character of its own. */
const NAMED: Readonly<Record<string, string>> = {
    Backspace: '\uE003',
    Tab: '\uE004',
    Enter: '\uE006',
    Shift: '\uE008',
    Control: '\uE009',
    Alt: '\uE00A',
    Escape: '\uE00C',
    PageUp: '\uE00E',
    PageDown: '\uE00F',
    End: '\uE010',
    Home: '\uE011',
    ArrowLeft: '\uE012',
    ArrowUp: '\uE013',
    ArrowRight: '\uE014',
    ArrowDown: '\uE015',
    Insert: '\uE016',
    Delete: '\uE017',
    Meta: '\uE03D'
};

const FIRST_FUNCTION_KEY = 0xe031;

export function webDriverKey(key: string): string {
    const number = Number(/^F(\d+)$/.exec(key)?.[1] ?? 0);
    if (number > 12) {
        throw new StepProblem('bad-key', `Firefox takes F1 to F12, and no ${key}`);
    }
    return number > 0 ? String.fromCharCode(FIRST_FUNCTION_KEY + number - 1) : (NAMED[key] ?? key);
}

/*
 * The edit a chord asks for where Firefox does not make it of the keys, such as Control+A on a Mac, so a chord does the
 * same in every browser on every machine.
 */
export function missingEdit({ key, phase, modifiers = 0 }: KeyInput, platform: NodeJS.Platform): string | null {
    const own = platform === 'darwin' ? META : CTRL;
    return phase === 'up' || (modifiers & own) !== 0 ? null : editCommand(key, modifiers);
}

/* Has the page make that edit once the key arrives, unless the page took the key for itself. */
export function editOnKeyScript(command: string): string {
    return `addEventListener('keydown', (event) => { if (!event.defaultPrevented) { document.execCommand(${JSON.stringify(command)}); } }, { once: true, signal: AbortSignal.timeout(1000) })`;
}
