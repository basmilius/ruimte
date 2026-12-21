/*
 * The control characters but tab and newline, the characters that reorder, hide or carry unseen text, and the
 * line and paragraph separators: nothing a person reads before they approve a command may hide part of it.
 */
const HIDES = /[^\P{Cc}\t\n]|\p{Cf}|\p{Default_Ignorable_Code_Point}|\p{Zl}|\p{Zp}/gu;

function pictureOf(character: string): string {
    const code = character.codePointAt(0)!;

    if (code < 0x20) {
        return String.fromCodePoint(0x2400 + code);
    }

    return code === 0x7f ? '␡' : `<U+${code.toString(16).toUpperCase().padStart(4, '0')}>`;
}

/*
 * Text a person approves, with nothing in it that hides what runs: a control character becomes its picture (␍ for a
 * carriage return) and any other hidden character its code point. Tabs and newlines stay.
 */
export function visibleText(text: string): string {
    return text.replace(HIDES, pictureOf);
}
