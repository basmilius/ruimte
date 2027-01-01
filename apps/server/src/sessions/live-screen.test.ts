import { describe, expect, test } from 'bun:test';
import { LiveScreen } from './live-screen.ts';

async function write(screen: LiveScreen, text: string): Promise<void> {
    await new Promise<void>((resolve) => screen.terminal.write(text, resolve));
}

async function screenOf(text: string, cols = 40, rows = 8): Promise<LiveScreen> {
    const screen = new LiveScreen(cols, rows);
    await write(screen, text);

    return screen;
}

/* Everything a person or a program can tell about a screen, read over the public API and not over what `pack` compares. */
function stateOf({ terminal, cwd }: LiveScreen) {
    const buffer = terminal.buffer.active;
    const rows: string[] = [];

    for (let row = 0; row < buffer.length; row++) {
        const line = buffer.getLine(row)!;
        let text = line.isWrapped ? 'wrapped ' : '';

        for (let column = 0; column < terminal.cols; column++) {
            const cell = line.getCell(column)!;
            const chars = cell.getChars();
            text += `${chars}:${cell.getWidth()}:${cell.getBgColorMode()}.${cell.getBgColor()}`;

            if (chars !== '') {
                const flags = [cell.isBold(), cell.isDim(), cell.isItalic(), cell.isUnderline(), cell.isInverse(), cell.isInvisible(), cell.isStrikethrough()];
                text += `:${cell.getFgColorMode()}.${cell.getFgColor()}:${flags.map((flag) => (flag === 0 ? '-' : '+')).join('')}`;
            }

            text += ' ';
        }

        rows.push(text);
    }

    return {
        rows,
        type: buffer.type,
        cursor: [buffer.cursorX, buffer.cursorY, buffer.baseY],
        modes: terminal.modes,
        cwd: cwd.snapshot(10_000)
    };
}

/* Packs and unpacks a screen, and holds the copy against the original before and after more output. */
async function expectSameAfterPacking(before: string, after: string): Promise<void> {
    const original = await screenOf(before);
    const packed = original.pack();
    expect(packed).not.toBeNull();
    const copy = LiveScreen.unpack(packed!);

    expect(stateOf(copy)).toEqual(stateOf(original));
    expect(copy.plainText()).toBe(original.plainText());
    expect(copy.serialize(5_000)).toBe(original.serialize(5_000));

    await Promise.all([write(original, after), write(copy, after)]);
    expect(stateOf(copy)).toEqual(stateOf(original));
}

describe('a packed screen comes back as it was, and goes on as it would have', () => {
    const scrolled = Array.from({ length: 60 }, (_, index) => `\x1b[3${index % 8}mline ${index}\x1b[0m`).join('\r\n');
    const cases: Record<string, [before: string, after: string]> = {
        'an empty screen': ['', 'first'],
        'colored lines with scrollback': [scrolled, '\r\nmore\x1b[A\x1b[K'],
        'wide characters and emoji': ['漢字 ❤️ 👨‍👩‍👧 🔥 e\u0301', '漢\u0301\r\n🚀'],
        'a combining mark that arrives after its letter': ['cafe', '\u0301 done'],
        'a repeat of the last character': ['ab', '\x1b[3b'],
        'a line that ends at the last column': ['x'.repeat(40), 'y'],
        'links and the text after them': ['\x1b]8;;https://ruimte.app\x07site\x1b]8;;\x07 rest', ' and \x1b]8;;https://ruimte.app/docs\x07docs\x1b]8;;\x07'],
        'an underline with a style beside a plain one': ['\x1b[4:3mcurly\x1b[4:1mplain', 'on\x1b[24moff'],
        'the style the next text is written in': ['\x1b[1;38;2;1;2;3;44mbold', ' still bold'],
        'the modes of a line editor': ['\x1b[?1h\x1b=\x1b[?2004h$ ', 'ls\x1b[?2004l'],
        'mouse and focus reports': ['\x1b[?1002h\x1b[?1006h\x1b[?1004h', '\x1b[?1002l'],
        'a saved cursor and its style': ['one\x1b[31m\x1b7\x1b[0m\r\ntwo', '\x1b8red'],
        'a scroll region with the origin mode': ['a\r\nb\r\nc\r\nd\x1b[2;3r\x1b[?6h', '\x1b[2;1Hin\r\nthe\r\nregion'],
        'tab stops of its own': ['\x1b[3g\x1b[1;11H\x1bH\r', 'a\tb'],
        'line drawing characters': ['\x1b(0lqqk', 'mqqj\x1b(Bq'],
        'a full screen program that ended': ['$ vim\r\n\x1b[?1049h\x1b[2;3Hfile\x1b[?1049l$ ', 'ls\r\n\x1b8'],
        'the folder of the shell': ['\x1b]7;file:///one\x07$ ls\r\nfile\r\n\x1b]7;file:///two\x07$ ', 'pwd\r\n/two\r\n']
    };

    for (const [name, [before, after]] of Object.entries(cases)) {
        test(name, () => expectSameAfterPacking(before, after));
    }

    test('any mix of them, or it is not packed', async () => {
        const pieces = [
            ...['word ', ' ', '漢字', '🔥', 'e\u0301', '─'.repeat(9), 'x'.repeat(55), '\r\n', '\r\n', '\r', '\b', '\t', '\x0e', '\x0f'],
            ...['0', '1', '4', '4:3', '7', '31', '42', '39', '49', '38;5;200', '48;2;1;2;3', '1"q'].map(
                (code) => `\x1b[${code}${code.endsWith('q') ? '' : 'm'}`
            ),
            ...['3;5H', '1K', 'K', 'J', '2;6r', 'r', '?6h', '?6l', '?7l', '?7h', '2b', '4h', '4l', 'L', '2M', '3P', '2@', '2S', 'T', '3X', '?1h', '3g'],
            ...['7', '8', '(0', '(B', 'H', 'M', ']7;file:///a\x07', '[?1049h\x1b[2Jfull\x1b[?1049l'].map((code) => `\x1b${code}`)
        ].map((piece) => (/^[\d?;]+[A-Za-z@]$|^[KJrLT]$/.test(piece) ? `\x1b[${piece}` : piece));
        let seed = 7;

        const next = (below: number): number => {
            seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff;

            return (seed >> 8) % below;
        };

        const output = (): string => Array.from({ length: 1 + next(25) }, () => pieces[next(pieces.length)]!).join('');
        let packedCount = 0;

        for (let round = 0; round < 300; round++) {
            const original = await screenOf(output(), 10 + next(40), 4 + next(8));
            original.terminal.resize(10 + next(40), 4 + next(8));
            await write(original, output());
            const packed = original.pack();

            if (packed !== null) {
                const copy = LiveScreen.unpack(packed);
                const more = output();
                expect({ round, ...stateOf(copy) }).toEqual({ round, ...stateOf(original) });
                await Promise.all([write(original, more), write(copy, more)]);
                expect({ round, ...stateOf(copy) }).toEqual({ round, ...stateOf(original) });
                packedCount += 1;
                copy.dispose();
            }

            original.dispose();
        }

        expect(packedCount).toBeGreaterThan(100);
    });
});

describe('a screen that text cannot hold is not packed', () => {
    const cases: Record<string, string> = {
        'half a color code': 'text\x1b[3',
        'half a title': '\x1b]0;a tit',
        'a bare escape': 'text\x1b',
        'half a device control string': '\x1bP+q54',
        'a program in the alternate screen': '$ vim\r\n\x1b[?1049hfile',
        'empty rows with a background under the last text': 'text\r\n\x1b[44m\x1b[J',
        'cells a selective erase leaves alone': '\x1b[1"qkept\x1b[0"q'
    };

    for (const [name, output] of Object.entries(cases)) {
        test(name, async () => {
            expect((await screenOf(output)).pack() === null).toBe(true);
        });
    }

    test('output the parser has not read', async () => {
        const screen = await screenOf('read');
        screen.terminal.write('not read');

        expect(screen.pack()).toBeNull();
        await write(screen, '');
        expect(screen.pack()).not.toBeNull();
    });

    test('a screen heavier than one frame carries, which loses its oldest lines as text', async () => {
        const row = Array.from({ length: 160 }, (_, column) => `\x1b[38;2;${column};1;2m\x1b[48;2;3;${column};4m▀`).join('');
        const screen = await screenOf(`oldest\r\n${`${row}\x1b[0m\r\n`.repeat(1000)}`, 160, 50);

        expect(screen.serialize(10_000)).not.toContain('oldest');
        expect(screen.pack()).toBeNull();
    });
});
