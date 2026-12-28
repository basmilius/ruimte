import type { SessionAttachResult } from '@ruimte/contracts';
import { matchDaemonWidths } from '@/terminal/unicode';

/* What the machine keeps of a screen (`SCROLLBACK_LINES` in `apps/server/src/sessions/session.ts`). */
const SCROLLBACK = 10_000;

/* The last lines of a serialized screen as plain text. A real terminal reads it, so cursor moves and colors are gone and a wrapped line is one again. */
export async function lastLinesOfScreen({ screen, cols, rows }: Pick<SessionAttachResult, 'screen' | 'cols' | 'rows'>, count: number): Promise<string[]> {
    const { Terminal } = await import('@xterm/xterm');
    const term = new Terminal({ cols, rows, scrollback: SCROLLBACK });

    try {
        matchDaemonWidths(term);
        await new Promise<void>((done) => term.write(screen, done));

        const buffer = term.buffer.active;
        const lines: string[] = [];

        for (let i = 0; i < buffer.length; i++) {
            const row = buffer.getLine(i);
            const wraps = buffer.getLine(i + 1)?.isWrapped === true;
            const text = row?.translateToString(!wraps) ?? '';

            if (row?.isWrapped === true && lines.length > 0) {
                lines[lines.length - 1] += text;
            } else {
                lines.push(text);
            }
        }

        while (lines.at(-1) === '') {
            lines.pop();
        }

        return lines.slice(-count);
    } finally {
        term.dispose();
    }
}
