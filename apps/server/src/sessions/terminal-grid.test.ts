import { afterEach, expect, test } from 'bun:test';
import { keepTerminalRows } from '@ruimte/contracts';
import { Terminal } from '@xterm/headless';

const open: Terminal[] = [];

afterEach(() => {
    for (const term of open.splice(0)) {
        term.dispose();
    }
});

function terminal(cols: number, rows: number, scrollback: number): Terminal {
    const term = new Terminal({ cols, rows, scrollback, allowProposedApi: true });
    keepTerminalRows(term);
    open.push(term);

    return term;
}

function write(term: Terminal, data: string) {
    return new Promise<void>((resolve) => term.write(data, resolve));
}

function lastRow(term: Terminal): string | undefined {
    const buffer = term.buffer.active;

    return buffer.getLine(buffer.baseY + term.rows - 1)?.translateToString(true);
}

// Both recipes come from fuzzing resizes. Without `keepTerminalRows` the last row does not exist afterwards.
test('a full screen program that is resized keeps every row of its screen', async () => {
    const term = terminal(21, 34, 10_000);
    await write(term, 'ab\r\n'.repeat(37));
    term.resize(14, 27);
    await write(term, `\x1b[?1049h${'x'.repeat(164)}${'ab\r\n'.repeat(50)}\x1b[9;73H`);
    term.resize(16, 33);

    await write(term, '\x1b[33;1Hhello');

    expect(term.buffer.active.type).toBe('alternate');
    expect(lastRow(term)).toBe('hello');
});

test('a terminal without scrollback keeps showing output after it is made taller twice', async () => {
    const term = terminal(42, 19, 0);
    await write(term, `${'ab\r\n'.repeat(46)}${'x'.repeat(376)}\x1b[10;23r\x1b[11;3H${'ab\r\n'.repeat(8)}`);
    term.resize(34, 25);
    term.resize(101, 40);

    await write(term, '\x1b[40;1Hhello');

    expect(lastRow(term)).toBe('hello');
});
