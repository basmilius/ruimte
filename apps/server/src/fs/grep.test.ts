import { describe, expect, test } from 'bun:test';
import type { GrepWorkerMessage, GrepWorkerRequest } from './grep-lines.ts';
import { readRipgrep, searchOnWorker, type RipgrepProcess } from './grep.ts';

const encoder = new TextEncoder();

/* A ripgrep that found one line and searches on until it is killed. */
class FakeRipgrep implements RipgrepProcess {
    readonly stdout: ReadableStream<Uint8Array>;
    readonly exited: Promise<number>;
    killed = false;
    private output!: ReadableStreamDefaultController<Uint8Array>;
    private readonly exit = Promise.withResolvers<number>();

    constructor() {
        this.exited = this.exit.promise;
        this.stdout = new ReadableStream({
            start: (controller) => {
                this.output = controller;
            }
        });
        this.write({ type: 'begin', data: { path: { text: './a.ts' } } });
        this.write({ type: 'match', data: { lines: { text: 'needle\n' }, line_number: 1, submatches: [{ start: 0, end: 6 }] } });
    }

    write(event: object): void {
        this.output.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
    }

    finish(): void {
        this.write({ type: 'summary', data: {} });
        this.end(0);
    }

    kill(): void {
        this.killed = true;
        this.end(143);
    }

    private end(code: number): void {
        this.output.close();
        this.exit.resolve(code);
    }
}

class FakeWorker {
    onmessage: Worker['onmessage'] = null;
    onerror: Worker['onerror'] = null;
    terminated = false;

    postMessage(): void {}

    terminate(): void {
        this.terminated = true;
    }

    say(message: GrepWorkerMessage): void {
        this.onmessage?.call(this as never, { data: message } as MessageEvent);
    }
}

const REQUEST: GrepWorkerRequest = { root: {} as never, paths: [], source: 'needle', flags: '', limit: 10 };
const HIT = { path: 'a.ts', line: 1, column: 0, length: 6, text: 'needle', before: [], after: [] };

describe('a search nobody waits for any more', () => {
    test('ends its ripgrep without failing, and leaves another one running', async () => {
        const overtaken = new FakeRipgrep();
        const beside = new FakeRipgrep();
        const newer = new AbortController();
        const old = readRipgrep(overtaken, 10, newer.signal);
        const other = readRipgrep(beside, 10, new AbortController().signal);

        newer.abort();

        expect((await old).truncated).toBe(true);
        expect([overtaken.killed, beside.killed]).toEqual([true, false]);

        beside.finish();

        expect(await other).toMatchObject({ files: [{ path: 'a.ts' }], truncated: false });
    });

    test('ends the worker and the clock of the search without ripgrep, and leaves another one running', async () => {
        const overtaken = new FakeWorker();
        const beside = new FakeWorker();
        const newer = new AbortController();
        let clocks = 2;
        const budget = () => () => void (clocks -= 1);
        const old = searchOnWorker(overtaken, REQUEST, false, { budget, signal: newer.signal });
        const other = searchOnWorker(beside, REQUEST, false, { budget, signal: new AbortController().signal });

        overtaken.say({ kind: 'file', matches: [HIT] });
        newer.abort();

        expect(await old).toEqual({ matches: [HIT], files: 1, truncated: true });
        expect([overtaken.terminated, beside.terminated, clocks]).toEqual([true, false, 1]);

        beside.say({ kind: 'file', matches: [HIT] });
        beside.say({ kind: 'done', truncated: false });

        expect(await other).toEqual({ matches: [HIT], files: 1, truncated: false });
    });
});
