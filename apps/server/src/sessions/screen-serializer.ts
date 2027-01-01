import type { Terminal } from '@xterm/headless';

/* How a cell packs its content and its colors into three numbers, as xterm.js lays a buffer line out. */
const CELL_SIZE = 3;
const CODE_POINT = 0x1fffff;
const COMBINED = 0x200000;
const WIDTH_SHIFT = 22;

const COLOR = 0x3ffffff;
const COLOR_MODE = 0x3000000;
const PALETTE_16 = 0x1000000;
const PALETTE_256 = 0x2000000;
const RGB = 0x3000000;

const FG_INVERSE = 0x4000000;
const FG_BOLD = 0x8000000;
const FG_UNDERLINE = 0x10000000;
const FG_BLINK = 0x20000000;
const FG_INVISIBLE = 0x40000000;
const FG_STRIKETHROUGH = 0x80000000;

const BG_ITALIC = 0x4000000;
const BG_DIM = 0x8000000;
const BG_EXTENDED = 0x10000000;
const BG_OVERLINE = 0x40000000;

interface CoreLine {
    readonly length: number;
    readonly isWrapped: boolean;
    readonly _data: Uint32Array;
    readonly _combined: Record<number, string>;
    readonly _extendedAttrs: Record<number, { readonly underlineStyle: number } | undefined>;
}

export interface CoreBuffer {
    readonly lines: { readonly length: number; get(index: number): CoreLine | undefined };
    readonly ybase: number;
    readonly x: number;
    readonly y: number;
}

export interface CoreTerminal {
    readonly buffers: { readonly normal: CoreBuffer; readonly alt: CoreBuffer; readonly active: CoreBuffer };
    readonly _inputHandler: { readonly _curAttrData: { readonly fg: number; readonly bg: number; isUnderline(): number } };
}

/*
 * What a cell is drawn in. `underline` is what xterm.js answers for it: one number for an underline
 * with a style of its own, another for a plain one, and going from one to the other writes the code again.
 */
interface Style {
    fg: number;
    bg: number;
    underline: number;
}

function underlineOf(line: CoreLine, column: number, fg: number, bg: number): number {
    return (bg & BG_EXTENDED) !== 0 && (line._extendedAttrs[column]?.underlineStyle ?? 0) !== 0 ? 1 : fg & FG_UNDERLINE;
}

/* Only the bits the mode reads count: a color set over an earlier one leaves the rest of that one behind. */
function sameColor(one: number, other: number): boolean {
    if ((one & COLOR) === (other & COLOR)) {
        return true;
    }

    const mode = one & COLOR_MODE;

    return mode === (other & COLOR_MODE) && mode !== RGB && (mode === 0 || (one & 0xff) === (other & 0xff));
}

function pushColor(codes: number[], color: number, base: 30 | 40): void {
    switch (color & COLOR_MODE) {
        case RGB:
            codes.push(base + 8, 2, (color >>> 16) & 0xff, (color >>> 8) & 0xff, color & 0xff);
            break;
        case PALETTE_16:
        case PALETTE_256: {
            const index = color & 0xff;

            if (index >= 16) {
                codes.push(base + 8, 5, index);
            } else {
                codes.push((index & 8) === 0 ? base + index : base + 60 + (index & 7));
            }

            break;
        }
        default:
            codes.push(base + 9);
    }
}

/* The codes that turn one style into the next, in the order the serialize addon of xterm.js writes them. */
function styleCodes(from: Style, to: Style): number[] {
    const codes: number[] = [];
    const fg = !sameColor(from.fg, to.fg);
    const bg = !sameColor(from.bg, to.bg);
    const fgFlags = from.fg ^ to.fg;
    const bgFlags = from.bg ^ to.bg;
    const flag = (changed: boolean, on: boolean, set: number, reset: number): void => {
        if (changed) {
            codes.push(on ? set : reset);
        }
    };

    if (to.fg === 0 && to.bg === 0) {
        const flags = FG_INVERSE | FG_BOLD | FG_BLINK | FG_INVISIBLE | FG_STRIKETHROUGH;
        const changed = fg || bg || (fgFlags & flags) !== 0 || (bgFlags & (BG_ITALIC | BG_DIM | BG_OVERLINE)) !== 0 || from.underline !== to.underline;

        return changed && (from.fg !== 0 || from.bg !== 0) ? [0] : [];
    }

    if (fg) {
        pushColor(codes, to.fg, 30);
    }

    if (bg) {
        pushColor(codes, to.bg, 40);
    }

    flag((fgFlags & FG_INVERSE) !== 0, (to.fg & FG_INVERSE) !== 0, 7, 27);
    flag((fgFlags & FG_BOLD) !== 0, (to.fg & FG_BOLD) !== 0, 1, 22);
    flag(from.underline !== to.underline, to.underline !== 0, 4, 24);
    flag((bgFlags & BG_OVERLINE) !== 0, (to.bg & BG_OVERLINE) !== 0, 53, 55);
    flag((fgFlags & FG_BLINK) !== 0, (to.fg & FG_BLINK) !== 0, 5, 25);
    flag((fgFlags & FG_INVISIBLE) !== 0, (to.fg & FG_INVISIBLE) !== 0, 8, 28);
    flag((bgFlags & BG_ITALIC) !== 0, (to.bg & BG_ITALIC) !== 0, 3, 23);
    flag((bgFlags & BG_DIM) !== 0, (to.bg & BG_DIM) !== 0, 2, 22);
    flag((fgFlags & FG_STRIKETHROUGH) !== 0, (to.fg & FG_STRIKETHROUGH) !== 0, 9, 29);

    return codes;
}

function bgOf(line: CoreLine, column: number): number {
    return line._data[column * CELL_SIZE + 2]!;
}

function widthOf(line: CoreLine, column: number): number {
    return line._data[column * CELL_SIZE]! >>> WIDTH_SHIFT;
}

function holdsText(line: CoreLine, column: number): boolean {
    return (line._data[column * CELL_SIZE]! & (CODE_POINT | COMBINED)) !== 0;
}

/*
 * Whether a line runs on into the next by itself when it is written again: its last cell has to hold
 * something, and nothing there may have a background of its own.
 */
function wrapsByItself(line: CoreLine, next: CoreLine, blank: number): boolean {
    const wide = widthOf(next, 0) > 1;

    if (holdsText(next, 0) && wide ? blank > 1 : blank > 0) {
        return false;
    }

    const last = line.length - 1;
    const settled = (column: number): boolean => holdsText(line, column) || widthOf(line, column) === 0;
    const joins = sameColor(bgOf(line, last), bgOf(next, 0));

    return (settled(last) && joins) || (wide && settled(last - 1) && joins && sameColor(bgOf(line, last - 1), bgOf(next, 0)));
}

/* The bytes that draw one buffer again from `start` on: every row, where the cursor stands and the style it writes in. */
function serializeBuffer(core: CoreTerminal, buffer: CoreBuffer, rows: number, cols: number, start: number): string {
    const { lines } = buffer;
    const end = lines.length - 1;
    const style: Style = { fg: 0, bg: 0, underline: 0 };
    const texts: string[] = [];
    const separators: string[] = [];
    // The background a blank cell gets by itself: that of the last style once the rows scroll, or of the first cell before any style.
    let blankBg = 0;
    let styledBg = bgOf(lines.get(0)!, 0);
    let cursorRow = start;
    let cursorColumn = 0;
    let contentRow = start;
    let contentColumn = 0;

    for (let row = start; row <= end; row++) {
        const line = lines.get(row)!;
        const data = line._data;
        const columns = row === end ? Math.min(cols, line.length) : line.length;
        let text = '';
        let blank = 0;
        let touched = -1;

        for (let column = 0, at = 0; column < columns; column++, at += CELL_SIZE) {
            const content = data[at]!;
            const width = content >>> WIDTH_SHIFT;

            if (width === 0) {
                continue;
            }

            const fg = data[at + 1]!;
            const bg = data[at + 2]!;
            const empty = (content & (CODE_POINT | COMBINED)) === 0;

            if (fg !== style.fg || bg !== style.bg || (bg & BG_EXTENDED) !== 0) {
                const next: Style = { fg, bg, underline: underlineOf(line, column, fg, bg) };
                // An empty cell shows only its background.
                const codes = empty && sameColor(style.bg, bg) ? null : styleCodes(style, next);

                if (codes !== null && codes.length > 0) {
                    if (blank > 0) {
                        text += sameColor(style.bg, blankBg) ? `\u001b[${blank}C` : `\u001b[${blank}X\u001b[${blank}C`;
                        blank = 0;
                    }

                    text += `\u001b[${codes.join(';')}m`;
                    touched = column;
                    style.fg = next.fg;
                    style.bg = styledBg = next.bg;
                    style.underline = next.underline;
                }
            }

            if (empty) {
                blank += width;

                continue;
            }

            if (blank > 0) {
                text += sameColor(style.bg, blankBg) ? `\u001b[${blank}C` : `\u001b[${blank}X\u001b[${blank}C`;
                blank = 0;
            }

            text += (content & COMBINED) === 0 ? String.fromCodePoint(content & CODE_POINT) : line._combined[column]!;
            touched = column + width;
        }

        if (touched !== -1) {
            contentRow = cursorRow = row;
            contentColumn = cursorColumn = touched;
        }

        if (blank > 0 && !sameColor(style.bg, blankBg)) {
            text += `\u001b[${blank}X`;
        }

        let separator = '';

        if (row !== end) {
            if (row - start >= rows) {
                blankBg = styledBg;
            }

            const next = lines.get(row + 1)!;

            if (!next.isWrapped) {
                separator = '\r\n';
                cursorRow = row + 1;
                cursorColumn = 0;
            } else if (!wrapsByItself(line, next, blank)) {
                // Text to force the wrap, which is taken away again on both sides of it.
                separator = `${'-'.repeat(blank + 1)}\u001b[1D\u001b[1X`;

                if (blank > 0) {
                    const kept = line.length - blank;
                    separator += `\u001b[A\u001b[${kept}C\u001b[${blank}X\u001b[${kept}D\u001b[B`;
                }

                contentRow = cursorRow = row + 1;
                contentColumn = cursorColumn = 0;
            }
        }

        texts.push(text);
        separators.push(separator);
    }

    let count = texts.length;

    // Without scrollback the empty rows under the last text are left out.
    if (lines.length - start <= rows) {
        count = contentRow + 1 - start;
        cursorRow = contentRow;
        cursorColumn = contentColumn;
    }

    let screen = '';

    for (let index = 0; index < count; index++) {
        screen += texts[index]!;

        if (index + 1 < count) {
            screen += separators[index]!;
        }
    }

    const down = buffer.ybase + buffer.y - cursorRow;
    const right = buffer.x - cursorColumn;

    if (down !== 0) {
        screen += down > 0 ? `\u001b[${down}B` : `\u001b[${-down}A`;
    }

    if (right !== 0) {
        screen += right > 0 ? `\u001b[${right}C` : `\u001b[${-right}D`;
    }

    const writing = core._inputHandler._curAttrData;
    const codes = styleCodes(style, { fg: writing.fg, bg: writing.bg, underline: writing.isUnderline() });

    return codes.length > 0 ? `${screen}\u001b[${codes.join(';')}m` : screen;
}

/* Two styles the text above writes the same, which names no link and gives every underline one look. */
function sameStyle(one: Style, other: Style): boolean {
    const fgFlags = (one.fg ^ other.fg) & ~COLOR & ~FG_UNDERLINE;
    const bgFlags = (one.bg ^ other.bg) & ~COLOR & ~BG_EXTENDED;
    const underline = (one.underline !== 0) === (other.underline !== 0);

    return fgFlags === 0 && bgFlags === 0 && underline && sameColor(one.fg, other.fg) && sameColor(one.bg, other.bg);
}

function sameLine(one: CoreLine, other: CoreLine): boolean {
    if (one.length !== other.length || one.isWrapped !== other.isWrapped) {
        return false;
    }

    const cells = one._data;
    const others = other._data;

    for (let column = 0, at = 0; column < one.length; column++, at += CELL_SIZE) {
        const content = cells[at]!;

        if (content !== others[at]! || ((content & COMBINED) !== 0 && one._combined[column] !== other._combined[column])) {
            return false;
        }

        const fg = cells[at + 1]!;
        const bg = cells[at + 2]!;
        const otherFg = others[at + 1]!;
        const otherBg = others[at + 2]!;

        if (fg === otherFg && bg === otherBg && (bg & BG_EXTENDED) === 0) {
            continue;
        }

        const style: Style = { fg, bg, underline: underlineOf(one, column, fg, bg) };
        const otherStyle: Style = { fg: otherFg, bg: otherBg, underline: underlineOf(other, column, otherFg, otherBg) };

        // An empty cell shows only its background.
        if ((content & (CODE_POINT | COMBINED)) === 0) {
            style.fg = otherStyle.fg = style.underline = otherStyle.underline = 0;
        }

        if (!sameStyle(style, otherStyle)) {
            return false;
        }
    }

    return true;
}

/*
 * Whether the normal buffers of two terminals hold the same rows.
 * The bytes of `serialize` cannot always bring a row back: a wrap whose text was erased is lost, and so
 * is the background of an empty row under the last text.
 */
export function sameScreen(one: CoreTerminal, other: CoreTerminal): boolean {
    const { normal } = one.buffers;
    const { normal: otherNormal } = other.buffers;

    if (normal.lines.length !== otherNormal.lines.length || normal.ybase !== otherNormal.ybase) {
        return false;
    }

    for (let row = 0; row < normal.lines.length; row++) {
        if (!sameLine(normal.lines.get(row)!, otherNormal.lines.get(row)!)) {
            return false;
        }
    }

    return true;
}

const MOUSE_MODES: Record<Terminal['modes']['mouseTrackingMode'], string> = {
    none: '',
    x10: '\u001b[?9h',
    vt200: '\u001b[?1000h',
    drag: '\u001b[?1002h',
    any: '\u001b[?1003h'
};

function serializeModes({ modes }: Terminal): string {
    return [
        modes.applicationCursorKeysMode ? '\u001b[?1h' : '',
        modes.applicationKeypadMode ? '\u001b[?66h' : '',
        modes.bracketedPasteMode ? '\u001b[?2004h' : '',
        modes.insertMode ? '\u001b[4h' : '',
        modes.originMode ? '\u001b[?6h' : '',
        modes.reverseWraparoundMode ? '\u001b[?45h' : '',
        modes.sendFocusMode ? '\u001b[?1004h' : '',
        modes.wraparoundMode ? '' : '\u001b[?7l',
        MOUSE_MODES[modes.mouseTrackingMode]
    ].join('');
}

/*
 * The bytes that draw a terminal again, the same ones `@xterm/addon-serialize` writes. The addon asks
 * every cell some thirty questions through the public API, and a full scrollback held up every other
 * client of the daemon meanwhile. This reads the packed numbers and looks closer only where a style
 * changes. The test holds it against the addon, so a new xterm.js that packs a cell another way fails there.
 */
export class ScreenSerializer {
    private readonly terminal: Terminal;

    constructor(terminal: Terminal) {
        this.terminal = terminal;
    }

    serialize(scrollback: number): string {
        const { terminal } = this;
        const core = (terminal as unknown as { readonly _core: CoreTerminal })._core;
        const { normal, alt, active } = core.buffers;
        const { rows, cols } = terminal;
        let screen = serializeBuffer(core, normal, rows, cols, Math.max(0, normal.lines.length - rows - scrollback));

        if (active === alt) {
            screen += `\u001b[?1049h\u001b[H${serializeBuffer(core, alt, rows, cols, 0)}`;
        }

        return screen + serializeModes(terminal);
    }
}
