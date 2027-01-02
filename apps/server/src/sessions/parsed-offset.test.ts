import { expect, test } from 'bun:test';
import { Terminal } from '@xterm/headless';
import { ParsedOffset, parserAtRest } from './parsed-offset.ts';

/* Where output has to be repeated from after a snapshot taken once `text` came in, read in `size` bytes at a time. */
async function offsetAfter(text: string | Uint8Array, size = 1024): Promise<number> {
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    const terminal = new Terminal({ allowProposedApi: true });
    const parsed = new ParsedOffset(100);

    for (let at = 0; at < bytes.length; at += size) {
        parsed.feed(bytes.subarray(at, at + size));
    }

    const offset = parsed.mark();
    await new Promise<void>((resolve) => terminal.write(new TextDecoder().decode(bytes, { stream: true }), resolve));
    const answer = offset(parserAtRest(terminal));
    terminal.dispose();

    return answer;
}

test('a screen between two sequences holds everything that came in', async () => {
    expect(await offsetAfter('\x1b[31mred\x1b[0m')).toBe(112);
});

test('a sequence that is still coming in is repeated from its escape', async () => {
    expect(await offsetAfter('ab\x1b[31')).toBe(102);
    expect(await offsetAfter('ab\x1b]0;a title')).toBe(102);
});

test('a character that is still coming in is repeated whole, however it was read', async () => {
    const partial = new TextEncoder().encode('ab€').subarray(0, 4);

    expect(await offsetAfter(partial)).toBe(102);
    expect(await offsetAfter(partial, 1)).toBe(102);
    expect(await offsetAfter('ab€')).toBe(105);
});
