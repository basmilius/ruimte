/* The lines above the screen a client gets, as many as the terminals on the desktop hold. The machine keeps more. */
export const SENT_SCROLLBACK_LINES = 5_000;

interface GridBuffer {
    readonly lines: { readonly length: number; push(line: unknown): void };
    ybase: number;
    ydisp: number;
    y: number;
    getBlankLine(): unknown;
}

interface GridCore {
    readonly buffers?: { readonly normal: GridBuffer; readonly alt: GridBuffer };
}

/* What this needs of xterm's terminal, on the daemon and in a browser alike. */
export interface GridTerminal {
    readonly rows: number;
    onResize(callback: () => void): { dispose(): void };
}

function fillRows(buffer: GridBuffer, rows: number): void {
    // The alternate screen has no lines until a program first opens it.
    if (buffer.lines.length === 0) {
        return;
    }

    const above = Math.max(0, buffer.lines.length - rows);

    if (buffer.ybase > above) {
        const moved = buffer.ybase - above;
        buffer.ybase = above;
        buffer.ydisp = Math.min(buffer.ydisp, above);
        buffer.y = Math.min(buffer.y + moved, rows - 1);
    }

    while (buffer.lines.length < rows) {
        buffer.lines.push(buffer.getBlankLine());
    }
}

/*
 * xterm 6.0.0 can leave a buffer with fewer lines than its screen has rows after a resize. The next write to a missing
 * row throws inside its parser, and that terminal never shows output again. Its public API reaches neither buffer's
 * lines, hence `_core`.
 */
export function keepTerminalRows(term: GridTerminal): { dispose(): void } {
    return term.onResize(() => {
        const buffers = (term as { _core?: GridCore })._core?.buffers;

        if (buffers === undefined) {
            return;
        }

        fillRows(buffers.normal, term.rows);
        fillRows(buffers.alt, term.rows);
    });
}
