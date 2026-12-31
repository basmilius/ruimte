import { StepProblem } from '../page-driver.ts';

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
