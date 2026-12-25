import { linkLineBounds, type TerminalLinkBounds } from '@adecore/terminal';
import type { ILink, Terminal } from '@xterm/xterm';
import { parseFileRef, resolveFileRef, type FileRef } from '@/surface/panels/file-links';

const SUFFIX = String.raw`(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)`;
// tsc and MSVC print `file.ts(12,5)`; only a file name may precede it, so `fn(2)` stays text.
const PAREN_SUFFIX = String.raw`\.[A-Za-z\d]+\(\d+(?:,\d+)?\)`;
// A traceback frame and a PHP message name the path before the line, so they come before the quoted and bare forms that would link the path alone.
const PYTHON_FRAME = String.raw`File "[^"\r\n]+", line \d+`;
const PHP_FRAME = String.raw`in (?:(?:[/\\]|[A-Za-z]:[\\/])[^\r\n"'<>\x60]*?\.[A-Za-z\d]+|[^\s"'<>\x60]+) on line \d+`;
// The part before the suffix stops at a colon, so grep's `src/a.ts:const x = 1` cannot reach a suffix further along the line.
const SEPARATED_PATH = String.raw`(?:\.?\.?[/\\]|[\w.-]+[/\\])[^\r\n"'<>\x60:]*?(?:${SUFFIX}|${PAREN_SUFFIX})`;
// grep's `src/a.ts:const x = 1` links the path and leaves the matched text out of the link. A digit or `//` after the colon is a position or a URL.
const GREP_PATH = String.raw`[^\s"'<>\x60:]*[/\\.][^\s"'<>\x60:]*(?=:(?!\d|//))`;
// A stack frame's absolute path may hold spaces and parentheses, so its parentheses mark where it ends. A second location in them is no part of the path.
const FRAME_LOCATION = String.raw`\((?:file://|[/\\]|[A-Za-z]:[\\/])(?:(?!:\d)[^()\r\n"'<>\x60]|\([^()\r\n]*\))*?${SUFFIX}\)`;
const CANDIDATES = new RegExp(
    [
        PYTHON_FRAME,
        PHP_FRAME,
        FRAME_LOCATION,
        String.raw`"[^"\r\n]+"${SUFFIX}?`,
        String.raw`'[^'\r\n]+'${SUFFIX}?`,
        String.raw`\x60[^\x60\r\n]+\x60${SUFFIX}?`,
        String.raw`<[^<>\r\n]+>${SUFFIX}?`,
        SEPARATED_PATH,
        GREP_PATH,
        String.raw`[^\s"'<>\x60]+`
    ].join('|'),
    'g'
);

// One pair around the whole candidate, so the brackets of `app/[id]/page.tsx` or `[id]/[slug]` are not taken for a wrapper.
const WRAPPED = /^(?:\(((?:[^()]|\([^()]*\))+)\)|\[((?:[^[\]]|\[[^[\]]*\])+)\]|\{((?:[^{}]|\{[^{}]*\})+)\})[.,;:!?]*$/;
// git puts `a/` and `b/` before the paths in these lines of a diff.
const DIFF_HEADER = /^(?:diff --git |--- |\+\+\+ )/;
// How far around the pointer's row a wrapped line is read. A longer path than this is no path, and reading a whole long line costs every row the pointer crosses.
const REACH = 2048;

export interface TerminalFileLink {
    ref: FileRef;
    text: string;
}

/* The zero-based buffer line where the wrapped line holding the one-based `row` starts. */
function logicalLineStart(term: Terminal, row: number): number {
    let first = row - 1;
    while (first > 0 && term.buffer.active.getLine(first)?.isWrapped) {
        first--;
    }
    return first;
}

/*
 * The text of a wrapped line with, for each UTF-16 unit, the one-based column and row of the cell it
 * came from. Two arrays of numbers and one reused cell, since this runs for every row a pointer crosses
 * and an object per cell was the cost.
 */
function bufferText(term: Terminal, first: number, last: number): { text: string; columns: number[]; rows: number[] } {
    const buffer = term.buffer.active;
    const cell = buffer.getNullCell();
    const columns: number[] = [];
    const rows: number[] = [];
    let text = '';

    for (let y = first; y <= last; y++) {
        const line = buffer.getLine(y);

        if (!line) {
            continue;
        }

        for (let x = 0; x < term.cols; x++) {
            const current = line.getCell(x, cell);

            if (!current || current.getWidth() === 0) {
                continue;
            }

            const chars = current.getChars();

            // xterm leaves an empty final cell when a wide glyph wraps; a typed space has chars.
            if (chars === '' && x === term.cols - 1) {
                const next = buffer.getLine(y + 1);

                if (next?.isWrapped && next.getCell(0, cell)?.getWidth() === 2) {
                    continue;
                }
            }

            const written = chars || ' ';

            for (let i = 0; i < written.length; i++) {
                columns.push(x + 1);
                rows.push(y + 1);
            }

            text += written;
        }
    }

    return { text, columns, rows };
}

export function terminalFileLinks(term: Terminal, row: number, cwd: string | null, endpointId: string): Array<TerminalFileLink & Pick<ILink, 'range'>> {
    const buffer = term.buffer.active;
    const start = logicalLineStart(term, row);
    const reach = Math.ceil(REACH / term.cols);
    let last = row - 1;

    while (last < row - 1 + reach && buffer.getLine(last + 1)?.isWrapped) {
        last++;
    }

    const { text, columns, rows } = bufferText(term, Math.max(start, row - 1 - reach), last);
    const inDiffHeader = DIFF_HEADER.test(bufferText(term, start, start).text);

    return Array.from(text.matchAll(CANDIDATES)).flatMap((match) => {
        let from = match.index;
        let candidate = match[0];

        // The link stays inside what wraps it, such as `at fn (/x.js:10:5)` or `[src/a.ts:5]`.
        const wrapped = WRAPPED.exec(candidate);

        if (wrapped) {
            from++;
            candidate = (wrapped[1] ?? wrapped[2] ?? wrapped[3])!;
        }

        const through = from + candidate.length - 1;
        const startRow = rows[from];
        const endRow = rows[through];

        if (startRow === undefined || endRow === undefined || row < startRow || row > endRow) {
            return [];
        }

        const ref = parseFileRef(candidate, true);

        if (ref === null || ref.directory) {
            return [];
        }

        const path = resolveFileRef(cwd, inDiffHeader ? { ...ref, path: ref.path.replace(/^[ab]\//, '') } : ref);

        if (path === null) {
            return [];
        }

        return [
            {
                ref: { ...ref, path, endpointId },
                text: candidate,
                range: { start: { x: columns[from]!, y: startRow }, end: { x: columns[through]!, y: endRow } }
            }
        ];
    });
}

export function bindTerminalFileLinks(
    term: Terminal,
    cwdAt: (row: number) => string | null,
    endpointId: string,
    callbacks: {
        open(link: TerminalFileLink, event: MouseEvent): void;
        hover(link: TerminalFileLink | null, bounds: TerminalLinkBounds | null): void;
    }
): () => void {
    let press: MouseEvent | null = null;
    let hovered: (TerminalFileLink & Pick<ILink, 'range'>) | null = null;
    const move = (event: MouseEvent): void => {
        if (!hovered) {
            return;
        }
        const screen = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect();
        const bounds = screen
            ? linkLineBounds(hovered.range, { cols: term.cols, rows: term.rows, viewportY: term.buffer.active.viewportY }, screen, event.clientY)
            : null;
        callbacks.hover(bounds ? hovered : null, bounds);
    };
    const leave = (): void => {
        hovered = null;
        callbacks.hover(null, null);
    };
    const remember = (event: MouseEvent): void => {
        press = event;
    };
    const cancel = (): void => {
        press = null;
        leave();
    };
    term.element?.addEventListener('mousedown', remember, true);
    term.element?.addEventListener('mousemove', move);
    term.element?.addEventListener('mouseleave', cancel);
    term.element?.addEventListener('pointercancel', cancel);
    term.element?.addEventListener('wheel', leave, { passive: true });
    const changes = [term.onScroll(leave), term.onResize(leave), term.onWriteParsed(leave)];
    const provider = term.registerLinkProvider({
        provideLinks(row, callback) {
            callback(
                terminalFileLinks(term, row, cwdAt(logicalLineStart(term, row) + 1), endpointId).map((link) => ({
                    ...link,
                    activate: (event) => {
                        // xterm activates on mouseup, even after a modifier-drag that makes no selection.
                        const clicked =
                            press !== null &&
                            press.button === 0 &&
                            event.button === 0 &&
                            Math.abs(press.clientX - event.clientX) <= 3 &&
                            Math.abs(press.clientY - event.clientY) <= 3;
                        press = null;
                        if (clicked && !event.defaultPrevented && !term.hasSelection()) {
                            callbacks.open(link, event);
                        }
                    },
                    hover: (event) => {
                        hovered = link;
                        move(event);
                    },
                    leave
                }))
            );
        }
    });
    return () => {
        provider.dispose();
        changes.forEach((change) => change.dispose());
        term.element?.removeEventListener('mousedown', remember, true);
        term.element?.removeEventListener('mousemove', move);
        term.element?.removeEventListener('mouseleave', cancel);
        term.element?.removeEventListener('pointercancel', cancel);
        term.element?.removeEventListener('wheel', leave);
        leave();
    };
}
