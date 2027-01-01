import { expect, test } from 'bun:test';
import { FakeMachine } from '../../testing/fake-machine';
import { servePartedFile } from '../../testing/large-file';
import { LargeDocument } from './large-document';

const LINES = Array.from({ length: 40_000 }, (_, i) => `line ${i} ${'é'.repeat(i % 20)}`);

/* A document whose reads have all come in once this settles, since the fake machine answers within a few microtasks. */
async function settled(document: LargeDocument, first: number, end: number): Promise<(string | null)[]> {
    document.want(first, end);

    for (let i = 0; i < 200; i += 1) {
        await Promise.resolve();
    }

    return Array.from({ length: end - first }, (_, i) => document.current().line(first + i));
}

async function open(text: string) {
    const machine = new FakeMachine();
    const file = { text, mtime: 1 };
    servePartedFile(machine, file);
    const document = new LargeDocument(machine, '/work/app.log', { size: Buffer.byteLength(text), mtime: 1 });
    await document.count();

    return { machine, file, document };
}

test('counts every line and reads only the block a line is in', async () => {
    const { machine, document } = await open(LINES.join('\n'));

    expect(document.current()).toMatchObject({ lineCount: 40_000, counted: true, failure: null });
    expect(await settled(document, 25_000, 25_003)).toEqual(LINES.slice(25_000, 25_003));
    expect(machine.requests('bytes.read')).toHaveLength(1);
    expect(await settled(document, 39_999, 40_000)).toEqual([LINES[39_999]!]);
});

test('a log that grew keeps its blocks and reads its last one again', async () => {
    const { machine, file, document } = await open(LINES.join('\n'));
    await settled(document, 0, 1);
    await settled(document, 39_999, 40_000);
    const read = machine.requests('bytes.read').length;
    const counted = machine.requests('fs.lineIndex').length;

    file.text += ' and more\nnew';
    await document.follow({ size: Buffer.byteLength(file.text), mtime: 2 });

    expect(document.current().lineCount).toBe(40_001);
    expect(await settled(document, 39_999, 40_001)).toEqual([`${LINES[39_999]} and more`, 'new']);
    expect(document.current().line(0)).toBe(LINES[0]!);
    expect(machine.requests('bytes.read')).toHaveLength(read + 1);
    expect(machine.requests('fs.lineIndex')).toHaveLength(counted + 1);
});

test('a file written anew, longer or shorter, shows its new lines', async () => {
    const { file, document } = await open(LINES.join('\n'));
    await settled(document, 0, 1);

    file.text = LINES.map((line) => line.toUpperCase()).join('\n') + '\nEND';
    await document.follow({ size: Buffer.byteLength(file.text), mtime: 2 });
    expect(await settled(document, 0, 1)).toEqual([LINES[0]!.toUpperCase()]);

    file.text = 'one\r\ntwo\r\n';
    await document.follow({ size: 10, mtime: 3 });
    expect(document.current().lineCount).toBe(3);
    expect(await settled(document, 0, 2)).toEqual(['one', 'two']);
});

test('of a line of megabytes only the start is fetched, and the line after it is there', async () => {
    const { machine, document } = await open(`${'x'.repeat(3_000_000)}\nafter`);

    const [long, after] = await settled(document, 0, 2);

    expect(long!.length).toBeGreaterThan(10_000);
    expect(after).toBe('after');
    expect(machine.requests('bytes.read').reduce((sum, piece) => sum + piece.length, 0)).toBeLessThan(200_000);
});

test('a dropped link keeps what was counted, and counting goes on from there', async () => {
    const machine = new FakeMachine();
    const text = LINES.join('\n');
    servePartedFile(machine, { text, mtime: 1 });
    const document = new LargeDocument(machine, '/work/app.log', { size: Buffer.byteLength(text), mtime: 1 });
    const stop = document.subscribe(() => machine.drop());
    await document.count();
    stop();
    const { lineCount } = document.current();

    expect(document.current()).toMatchObject({ counted: false, failure: null });
    expect(lineCount).toBeGreaterThan(1);

    machine.reopen();
    await document.count();
    expect(document.current()).toMatchObject({ lineCount: 40_000, counted: true, failure: null });
    expect(machine.requests('fs.lineIndex')[1]!.offset).toBeGreaterThan(0);
});
