import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { Terminal } from '@xterm/headless';
import { LiveScreen } from './live-screen.ts';
import { RESTORED_TEXT, type Session } from './session.ts';
import { scheduleSnapshots } from './snapshot-store.ts';
import { Recorder, makeHarness, type Harness } from './test-helpers.ts';

// The first pass only sees the terminal as it is; the ones after it count.
const RUNNING_PASSES = 31;
const ENDED_PASSES = 7;

let harness: Harness;

beforeEach(async () => {
    harness = await makeHarness();
});

afterEach(async () => {
    await harness.cleanup();
});

/* Runs passes until the terminal is packed and answers how many it took; null when it never was. */
async function passesToPack(session: Session, limit = 100): Promise<number | null> {
    await session.serializeScreen();

    for (let pass = 1; pass <= limit; pass++) {
        if (session.packAtRest()) {
            return pass;
        }
    }

    return null;
}

/* Two sessions fed the same bytes, of which only the first is ever packed. */
async function twins(): Promise<{ packed: Session; plain: Session; emit(text: string): void; emitBytes(bytes: Uint8Array): void }> {
    await harness.create('packed');
    await harness.create('plain');
    const ptys = ['packed', 'plain'].map((id) => harness.adapter.forSession(id));

    return {
        packed: harness.manager.get('packed')!,
        plain: harness.manager.get('plain')!,
        emit: (text) => ptys.forEach((pty) => pty.emit(text)),
        emitBytes: (bytes) => ptys.forEach((pty) => pty.emitBytes(bytes))
    };
}

function numbered(from: number, to: number): string[] {
    return Array.from({ length: to - from }, (_, index) => `line ${from + index}`);
}

/* The lines a client shows after its screen and the stream behind it. */
async function shown(screen: string, output: string): Promise<string[]> {
    const terminal = new Terminal({ cols: 80, rows: 24, scrollback: 10_000, allowProposedApi: true });
    await new Promise<void>((resolve) => terminal.write(screen + output, resolve));
    const buffer = terminal.buffer.active;
    const lines = Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)!.translateToString(true));
    terminal.dispose();

    return lines.filter((line) => line !== '');
}

describe('when a terminal is packed', () => {
    test('five minutes of passes for a running shell, one minute for an ended one', async () => {
        await harness.create('running');
        await harness.create('ended');
        harness.adapter.forSession('ended').exit(0);

        expect(await passesToPack(harness.manager.get('running')!)).toBe(RUNNING_PASSES);
        expect(await passesToPack(harness.manager.get('ended')!)).toBe(ENDED_PASSES);
    });

    test('output, a reader and a resize each start the wait over, so one that prints now and then keeps its cells', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        const uses = [
            () => harness.adapter.forSession('s1').emit('tick\r\n'),
            () => session.plainText(),
            () => session.resize(session.cols + 1, 24),
            () => session.notice('a message')
        ];

        for (const use of uses) {
            for (let pass = 1; pass < RUNNING_PASSES; pass++) {
                expect(session.packAtRest()).toBe(false);
            }

            await use();
        }

        expect(await passesToPack(session)).toBe(RUNNING_PASSES);
    });

    test('never while a client is attached, and not again until it was used', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        await harness.manager.attach('s1', 'c1', 80, 24);
        expect(await passesToPack(session)).toBeNull();

        harness.manager.detach('s1', 'c1');
        expect(await passesToPack(session)).not.toBeNull();
        expect(session.packAtRest()).toBe(false);
    });

    test('a screen text cannot hold is tried once per use, not at every pass', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        const pty = harness.adapter.forSession('s1');
        const pack = spyOn(LiveScreen.prototype, 'pack');

        try {
            pty.emit('$ vim\r\n\x1b[?1049hfile');
            expect(await passesToPack(session, 200)).toBeNull();
            expect(pack).toHaveBeenCalledTimes(1);

            pty.emit('\x1b[?1049l$ ');
            expect(await passesToPack(session)).toBe(RUNNING_PASSES);
        } finally {
            pack.mockRestore();
        }
    });

    test('the snapshot timer drives it, after the screen went to the disk, and the final pass leaves it be', async () => {
        await harness.create('s1');
        const order: string[] = [];
        const source = {
            snapshotAll: (final: boolean) => {
                order.push(final ? 'final' : 'timer');

                return harness.manager.snapshotAll(final);
            },
            packAtRest: () => {
                order.push('pack');

                return harness.manager.packAtRest();
            }
        };
        const interval = spyOn(globalThis, 'setInterval');

        try {
            const schedule = scheduleSnapshots(source, harness.snapshots);
            const pass = interval.mock.calls.at(-1)![0] as () => void;
            pass();
            await schedule.flush();
            schedule.stop();
            expect(order).toEqual(['timer', 'pack', 'final']);
        } finally {
            interval.mockRestore();
        }
    });
});

describe('a packed terminal loses and doubles nothing', () => {
    test('output after it goes on where the screen was', async () => {
        const { packed, plain, emit } = await twins();
        emit(`${numbered(0, 300).join('\r\n')}\x1b[33m\r\nhalf a `);
        expect(await passesToPack(packed)).not.toBeNull();

        emit('line\x1b[0m\r\nnext\r\n');

        expect(await packed.serializeScreen()).toBe(await plain.serializeScreen());
        expect(await packed.plainText()).toEndWith('half a line\nnext');
    });

    test('a character split over two reads arrives whole when the terminal was packed between them', async () => {
        const { packed, plain, emitBytes } = await twins();
        const bytes = new TextEncoder().encode('a 🔥 b');
        emitBytes(bytes.slice(0, 4));
        expect(await passesToPack(packed)).not.toBeNull();

        emitBytes(bytes.slice(4));

        expect(await packed.plainText()).toBe('a 🔥 b');
        expect(await packed.serializeScreen()).toBe(await plain.serializeScreen());
    });

    test('an escape sequence split over two reads keeps the cells until its end came', async () => {
        const { packed, plain, emit } = await twins();
        emit('plain \x1b[3');
        expect(await passesToPack(packed)).toBeNull();

        emit('1mred');
        expect(await passesToPack(packed)).not.toBeNull();

        expect(await packed.serializeScreen()).toBe(await plain.serializeScreen());
    });

    test('a client that attaches while output arrives has every line exactly once', async () => {
        const recorder = new Recorder();
        harness.manager.subscribe('c1', recorder.sink());
        await harness.create('s1');
        const pty = harness.adapter.forSession('s1');
        const emit = (from: number, to: number): void => numbered(from, to).forEach((line) => pty.emit(`${line}\r\n`));
        emit(0, 200);
        expect(await passesToPack(harness.manager.get('s1')!)).not.toBeNull();

        emit(200, 210);
        const attaching = harness.manager.attach('s1', 'c1', 80, 24);
        emit(210, 220);
        const { screen } = await attaching;
        emit(220, 230);
        harness.manager.get('s1')!.flush();

        expect(await shown(screen, recorder.output)).toEqual(numbered(0, 230));
    });

    test('an attach that is the first use gets the screen, and output right behind it follows in the stream', async () => {
        const recorder = new Recorder();
        harness.manager.subscribe('c1', recorder.sink());
        await harness.create('s1');
        const pty = harness.adapter.forSession('s1');
        pty.emit('before\r\n');
        expect(await passesToPack(harness.manager.get('s1')!)).not.toBeNull();

        const attaching = harness.manager.attach('s1', 'c1', 80, 24);
        pty.emit('after\r\n');
        const { screen } = await attaching;
        harness.manager.get('s1')!.flush();

        expect(screen).toContain('before');
        expect(screen).not.toContain('after');
        expect(recorder.output).toBe('after\r\n');
    });

    test('an attach at another grid reflows it as it would have', async () => {
        const { packed, plain, emit } = await twins();
        emit(`${'a long line that wraps once the terminal is narrow '.repeat(3)}\r\n漢字 and 🔥\r\n$ `);
        expect(await passesToPack(packed)).not.toBeNull();

        const [one, other] = await Promise.all(['packed', 'plain'].map((id) => harness.manager.attach(id, 'c1', 33, 10)));

        expect(one).toEqual(other!);
        expect(harness.adapter.forSession('packed').resizes).toEqual([{ cols: 33, rows: 10 }]);
        expect(await packed.serializeScreen()).toBe(await plain.serializeScreen());
    });

    test('a query from before is not answered again', async () => {
        await harness.create('s1');
        const pty = harness.adapter.forSession('s1');
        pty.emit('\x1b[6n\x1b[c\x1b]11;?\x07$ ');
        const session = harness.manager.get('s1')!;
        expect(await passesToPack(session)).not.toBeNull();
        await session.plainText();

        expect(pty.input).toEqual([]);
    });

    test('a clear empties it but for the prompt', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        harness.adapter.forSession('s1').emit(`${numbered(0, 100).join('\r\n')}\r\n$ `);
        expect(await passesToPack(session)).not.toBeNull();

        await harness.manager.clear('s1');

        expect(await session.plainText()).toBe('$ ');
    });

    test('an exit reports its code, and the last screen reaches the disk and the next shell', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        harness.adapter.forSession('s1').emit('the last words\r\n');
        const schedule = scheduleSnapshots(harness.manager, harness.snapshots);

        try {
            const before = await session.serializeScreen();
            expect(await passesToPack(session)).not.toBeNull();
            const unpack = spyOn(LiveScreen, 'unpack');

            try {
                harness.adapter.forSession('s1').exit(3);
                await schedule.flush();
                expect(unpack).not.toHaveBeenCalled();
            } finally {
                unpack.mockRestore();
            }

            expect(session.exitCode).toBe(3);
            expect(await harness.snapshots.read('s1')).toBe(before);
        } finally {
            schedule.stop();
        }

        await harness.create('s1');
        const text = await harness.manager.get('s1')!.plainText();
        expect(text).toStartWith('the last words');
        expect(text).toContain(RESTORED_TEXT);
    });
});

describe('how much of a screen goes where', () => {
    test('an agent and the disk get ten thousand lines, a client five thousand, packed or not', async () => {
        await harness.create('s1');
        const session = harness.manager.get('s1')!;
        const lines = numbered(0, 12_000);
        harness.adapter.forSession('s1').emit(lines.join('\r\n'));
        const kept = lines.slice(-10_024);

        expect((await session.plainText()).split('\n')).toEqual(kept);
        expect(await shown(await session.serializeScreen(), '')).toEqual(kept);
        expect(await passesToPack(session)).not.toBeNull();
        expect(await shown(await session.serializeScreen(), '')).toEqual(kept);

        const { screen } = await harness.manager.attach('s1', 'c1', 80, 24);
        expect(await shown(screen, '')).toEqual(lines.slice(-5_024));
        expect((await session.plainText()).split('\n')).toEqual(kept);
    });
});
