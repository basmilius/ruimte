import { describe, expect, test } from 'bun:test';
import { SerializeAddon } from '@xterm/addon-serialize';
import { Terminal } from '@xterm/headless';
import { ScreenSerializer } from './screen-serializer.ts';

async function screensOf(output: string, options: { cols?: number; rows?: number; scrollback?: number; resize?: [number, number] } = {}) {
    const terminal = new Terminal({ cols: options.cols ?? 12, rows: options.rows ?? 4, scrollback: 50, allowProposedApi: true });
    const addon = new SerializeAddon();
    terminal.loadAddon(addon);
    await new Promise<void>((done) => terminal.write(output, done));

    if (options.resize !== undefined) {
        terminal.resize(...options.resize);
    }

    const scrollback = options.scrollback ?? 50;

    return { own: new ScreenSerializer(terminal).serialize(scrollback), addon: addon.serialize({ scrollback }) };
}

describe('ScreenSerializer writes what the serialize addon writes', () => {
    const cases: Record<string, string> = {
        'an empty screen': '',
        'plain lines with scrollback': Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\r\n'),
        'every flag set and taken back': '\x1b[1;2;3;4;5;7;8;9;53mall\x1b[22;23;24;25;27;28;29;55mnone',
        'the color forms': '\x1b[31;42ma\x1b[91;102mb\x1b[38;5;200;48;5;9mc\x1b[38;2;1;2;3;48;2;4;5;6md\x1b[39;49me',
        'a palette color over an RGB one': '\x1b[48;2;200;100;50m \x1b[41ma\x1b[0m\x1b[41mb',
        'an underline with a style beside a plain one': '\x1b[4:3mcurly\x1b[4:1mplain\x1b[24mnone',
        'a colored background past the text': '\x1b[44mtext\x1b[K\r\n\x1b[Knext\x1b[0m\r\n\r\nend',
        'wide and combined characters': '漢字かな漢字かな e\u0301👩‍💻',
        'lines that wrap': 'a long line that wraps over more than two rows',
        'a wrap its last cell no longer forces': `${'x'.repeat(20)}\x1b[1;10H\x1b[K\x1b[4;1H`,
        'a cursor moved off the text': 'one\r\ntwo\x1b[1;8H',
        'the alternate screen': 'shell\r\n\x1b[?1049h\x1b[2;3H\x1b[7mfull screen',
        'the modes': '\x1b[?1h\x1b[?6h\x1b[?7l\x1b[?66h\x1b[?1002h\x1b[?1004h\x1b[?2004h\x1b[4h'
    };

    for (const [name, output] of Object.entries(cases)) {
        test(name, async () => {
            const { own, addon } = await screensOf(output);

            expect(own).toBe(addon);
        });
    }

    test('a part of the scrollback, after a resize', async () => {
        const output = Array.from({ length: 30 }, (_, index) => `\x1b[3${index % 8}mrow ${index} with some text`).join('\r\n');
        const { own, addon } = await screensOf(output, { scrollback: 5, resize: [7, 6] });

        expect(own).toBe(addon);
    });
});
