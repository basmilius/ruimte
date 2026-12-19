/*
 * The C0 controls but tab and newline, DEL and the C1 controls, and the marks that reorder or hide what follows them:
 * nothing a person reads before they approve a command may hide part of it.
 */
function hides(code: number): boolean {
    return (
        (code < 0x20 && code !== 0x09 && code !== 0x0a) ||
        (code >= 0x7f && code <= 0x9f) ||
        (code >= 0x200b && code <= 0x200f) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2060 && code <= 0x2064) ||
        (code >= 0x2066 && code <= 0x2069) ||
        code === 0xfeff
    );
}

/*
 * Text a person approves, with nothing in it that hides what runs: a control character becomes its picture (␍ for a
 * carriage return that would draw over the line) and a mark that reorders or hides text its code point. Tabs and
 * newlines stay, for a block that keeps them, so a command of several lines reads as several lines.
 */
export function visibleText(text: string): string {
    let shown = '';

    for (const character of text) {
        const code = character.codePointAt(0)!;

        if (!hides(code)) {
            shown += character;
        } else if (code < 0x20) {
            shown += String.fromCodePoint(0x2400 + code);
        } else if (code === 0x7f) {
            shown += '␡';
        } else {
            shown += `<U+${code.toString(16).toUpperCase().padStart(4, '0')}>`;
        }
    }

    return shown;
}
