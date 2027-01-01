import { keepTerminalRows, trackTerminalCwd, type TerminalCwd } from '@ruimte/contracts';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { Terminal } from '@xterm/headless';
import { SCREEN_MAX_BYTES, fitScreen, jsonExceeds } from './fit-screen.ts';
import { ScreenSerializer, sameScreen, type CoreBuffer, type CoreTerminal } from './screen-serializer.ts';

/* The lines above the screen a terminal keeps here, for agents, launches and the snapshot on disk. */
export const KEPT_SCROLLBACK_LINES = 10_000;

const PARSER_GROUND = 0;

interface WritingStyle {
    readonly fg: number;
    readonly bg: number;
    isUnderline(): number;
    clone(): WritingStyle;
}

/* What a buffer knows beyond its cells: where the cursor stands and was saved, its scroll region and its tab stops. */
interface BufferState {
    x: number;
    y: number;
    savedX: number;
    savedY: number;
    savedCurAttrData: WritingStyle;
    savedCharset: unknown;
    scrollTop: number;
    scrollBottom: number;
    tabs: object;
}

interface CharsetState {
    charset: unknown;
    glevel: number;
    _charsets: unknown[];
}

type StatefulBuffer = CoreBuffer & BufferState;

interface Core extends CoreTerminal {
    readonly buffers: { readonly normal: StatefulBuffer; readonly alt: StatefulBuffer; readonly active: StatefulBuffer };
    readonly coreService: { isCursorHidden: boolean; readonly decPrivateModes: object };
    readonly coreMouseService: { activeEncoding: string };
    readonly _charsetService: CharsetState;
    readonly _inputHandler: {
        _curAttrData: WritingStyle;
        readonly _parser: { readonly currentState: number; precedingJoinState: number };
        readonly _stringDecoder: { readonly _interim: number };
    };
    readonly _writeBuffer: { readonly _writeBuffer: readonly unknown[]; writeSync(data: string): void };
}

/* What a program set that the serialized text does not say, taken over as it is. */
interface ProgramState {
    normal: BufferState;
    alt: BufferState;
    // What the next text is written in. A link it stands in is lost, and no screen a client gets names links.
    style: WritingStyle;
    charsets: CharsetState;
    modes: object;
    cursorHidden: boolean;
    mouseEncoding: string;
    // The last character printed, which a combining mark that follows joins and `CSI b` repeats.
    joinState: number;
}

/* A terminal nobody looks at, as the text that draws it again and the state beside that text. */
export interface PackedScreen {
    readonly cols: number;
    readonly rows: number;
    // As bytes, since a string of joined pieces keeps every piece and takes two bytes per character past Latin-1.
    readonly text: Uint8Array;
    readonly state: ProgramState;
}

function coreOf(terminal: Terminal): Core {
    return (terminal as unknown as { readonly _core: Core })._core;
}

function bufferState({ x, y, savedX, savedY, savedCurAttrData, savedCharset, scrollTop, scrollBottom, tabs }: BufferState): BufferState {
    return { x, y, savedX, savedY, savedCurAttrData: savedCurAttrData.clone(), savedCharset, scrollTop, scrollBottom, tabs: { ...tabs } };
}

function charsetState({ charset, glevel, _charsets }: CharsetState): CharsetState {
    return { charset, glevel, _charsets: [..._charsets] };
}

/*
 * The emulator that holds the screen of one terminal, as cells. A full one takes some twenty times
 * what the same screen takes as text, so `pack` hands over that text and `unpack` builds the emulator
 * again. Both run without an await, so no output and no reader can come in between.
 */
export class LiveScreen {
    readonly terminal: Terminal;
    readonly cwd: TerminalCwd;
    private readonly serializer: ScreenSerializer;

    constructor(cols: number, rows: number) {
        this.terminal = new Terminal({ cols, rows, scrollback: KEPT_SCROLLBACK_LINES, allowProposedApi: true });
        // The clients measure with Unicode 11 too (`matchDaemonWidths`), so a screen lands on the cells of the live stream.
        this.terminal.loadAddon(new Unicode11Addon());
        this.terminal.unicode.activeVersion = '11';
        keepTerminalRows(this.terminal);
        this.serializer = new ScreenSerializer(this.terminal);
        this.cwd = trackTerminalCwd(this.terminal, process.platform);
    }

    static unpack({ cols, rows, text, state }: PackedScreen): LiveScreen {
        const screen = new LiveScreen(cols, rows);
        const core = coreOf(screen.terminal);
        // Nothing else was written to this terminal and no parser handler here is async, the two cases `writeSync` cannot do.
        core._writeBuffer.writeSync(new TextDecoder().decode(text));
        Object.assign(core.buffers.normal, state.normal);
        Object.assign(core.buffers.alt, state.alt);
        core._inputHandler._curAttrData = state.style.clone();
        Object.assign(core._charsetService, state.charsets);
        Object.assign(core.coreService.decPrivateModes, state.modes);
        core.coreService.isCursorHidden = state.cursorHidden;
        core.coreMouseService.activeEncoding = state.mouseEncoding;
        core._inputHandler._parser.precedingJoinState = state.joinState;

        return screen;
    }

    /* The bytes that draw this screen again, with at most this many lines above it and never more than a frame carries. */
    serialize(scrollback: number): string {
        return fitScreen((lines) => this.textOf(lines), scrollback);
    }

    plainText(): string {
        const buffer = this.terminal.buffer.active;
        const lines: string[] = [];

        for (let i = 0; i < buffer.length; i++) {
            lines.push(buffer.getLine(i)?.translateToString(true) ?? '');
        }

        while (lines.length > 0 && lines[lines.length - 1] === '') {
            lines.pop();
        }

        return lines.join('\n');
    }

    /*
     * This screen as text, or null while text cannot say all of it: output the parser has not read,
     * half an escape sequence, a program in the alternate screen, or a screen so heavy that `serialize`
     * drops lines of it. What is left is unpacked once and compared cell by cell, so a screen the text
     * would change stays as it is. The caller disposes this one.
     */
    pack(): PackedScreen | null {
        const core = coreOf(this.terminal);
        const { _parser: parser, _stringDecoder: decoder } = core._inputHandler;
        const { normal, alt, active } = core.buffers;

        if (core._writeBuffer._writeBuffer.length > 0 || parser.currentState !== PARSER_GROUND || decoder._interim !== 0) {
            return null;
        }

        if (active === alt) {
            return null;
        }

        const text = this.textOf(KEPT_SCROLLBACK_LINES);

        if (jsonExceeds(text, SCREEN_MAX_BYTES)) {
            return null;
        }

        const packed: PackedScreen = {
            cols: this.terminal.cols,
            rows: this.terminal.rows,
            text: Buffer.from(text),
            state: {
                normal: bufferState(normal),
                alt: bufferState(alt),
                style: core._inputHandler._curAttrData.clone(),
                charsets: charsetState(core._charsetService),
                modes: { ...core.coreService.decPrivateModes },
                cursorHidden: core.coreService.isCursorHidden,
                mouseEncoding: core.coreMouseService.activeEncoding,
                joinState: parser.precedingJoinState
            }
        };
        const copy = LiveScreen.unpack(packed);
        const same = sameScreen(core, coreOf(copy.terminal)) && copy.cwd.snapshot(KEPT_SCROLLBACK_LINES) === this.cwd.snapshot(KEPT_SCROLLBACK_LINES);
        copy.dispose();

        return same ? packed : null;
    }

    dispose(): void {
        this.cwd.dispose();
        this.terminal.dispose();
    }

    private textOf(scrollback: number): string {
        return this.serializer.serialize(scrollback) + this.cwd.snapshot(scrollback);
    }
}
