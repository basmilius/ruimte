/*
 * A stored thread may hold a `ruimte-context` command, whose `--text "a\nb"` still carries the backslash,
 * so the client reads the escapes to draw the message. Only these three: a `\d` in a message stays a `\d`.
 */
export function unescapeText(value: string): string {
    return value.replace(/\\([\\nt])/g, (_match, char: string) => {
        if (char === 'n') {
            return '\n';
        }
        return char === 't' ? '\t' : '\\';
    });
}
