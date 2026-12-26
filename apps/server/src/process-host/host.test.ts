import { beforeEach, describe, expect, test } from 'bun:test';
import { ManualTimers } from '../computer/computer-test-helpers.ts';
import { FakePtyAdapter } from '../pty/fake-pty.ts';
import type { PtySpawnOptions } from '../pty/pty.ts';
import { ProcessHost, type DaemonLink } from './host.ts';
import type { HostMessage, HostOutput } from './protocol.ts';

const OPTIONS: PtySpawnOptions = { shell: '/bin/sh', args: [], cwd: '/', cols: 80, rows: 24, env: { RUIMTE_SESSION_ID: 's1' } };

class Daemon implements DaemonLink {
    readonly messages: HostMessage[] = [];
    readonly outputs: { offset: number; text: string }[] = [];

    send(message: HostMessage): void {
        this.messages.push(message);
    }

    output({ offset, bytes }: HostOutput): void {
        this.outputs.push({ offset, text: new TextDecoder().decode(bytes) });
    }

    get held() {
        const hello = this.messages.find((message) => message.type === 'hello');

        return hello?.type === 'hello' ? hello.processes : [];
    }
}

let adapter: FakePtyAdapter;
let timers: ManualTimers;
let turns: (() => void)[];
let pauses: number;
let exited: boolean;
let host: ProcessHost;

/* The event loop coming round, which is when the reads of a turn leave together. */
function turn(): void {
    for (const run of turns.splice(0)) {
        run();
    }
}

async function start(daemon: Daemon): Promise<void> {
    host.connect(daemon);
    host.receive(daemon, { type: 'spawn', request: 1, options: OPTIONS });
    await Promise.resolve();
    await Promise.resolve();
}

beforeEach(() => {
    adapter = new FakePtyAdapter();
    timers = new ManualTimers();
    turns = [];
    pauses = 0;
    exited = false;
    host = new ProcessHost({
        adapter,
        makeBackend: () => {
            throw new Error('no chats here');
        },
        build: 'b1',
        pid: 1,
        timers,
        soon: (run) => void turns.push(run),
        pause: () => void (pauses += 1),
        exit: () => {
            exited = true;
        }
    });
});

describe('a process and its daemon', () => {
    test('the reads of one turn leave as one piece, and what is typed reaches the process', async () => {
        const daemon = new Daemon();
        await start(daemon);
        const pty = adapter.spawned[0]!;
        pty.emit('one ');
        pty.emit('two');
        turn();
        host.receive(daemon, { type: 'write', id: 1, data: 'ls\n' });

        expect(daemon.messages).toContainEqual({ type: 'spawned', request: 1, id: 1, pid: pty.pid });
        expect(daemon.outputs).toEqual([{ offset: 0, text: 'one two' }]);
        expect(pty.typed).toBe('ls\n');
    });

    test('a process that runs far ahead of the screen is held back until the screen catches up', async () => {
        const daemon = new Daemon();
        await start(daemon);
        const pty = adapter.spawned[0]!;
        const flood = 'x'.repeat(128 * 1024);
        pty.emit(flood);
        pty.emit(flood);
        expect(pauses).toBe(0);
        pty.emit('more');
        expect(pauses).toBe(1);
        turn();
        host.receive(daemon, { type: 'read', id: 1, offset: 256 * 1024 });
        pty.emit('more');
        expect(pauses).toBe(1);
    });
});

describe('a daemon that is replaced', () => {
    test('the next one gets the note, the size and only the output no snapshot holds', async () => {
        const first = new Daemon();
        await start(first);
        const pty = adapter.spawned[0]!;
        pty.emit('saved');
        turn();
        host.receive(first, { type: 'remember', id: 1, note: 'the session' });
        host.receive(first, { type: 'resize', id: 1, cols: 100, rows: 30 });
        host.receive(first, { type: 'saved', id: 1, offset: 5 });
        host.disconnect(first);
        pty.emit(' meanwhile');
        turn();

        const second = new Daemon();
        expect(host.connect(second)).toBe(true);
        expect(second.held).toEqual([{ id: 1, pid: pty.pid, cols: 100, rows: 30, note: 'the session', from: 5, exitCode: null }]);
        expect(second.outputs).toEqual([]);
        host.receive(second, { type: 'follow', id: 1 });
        pty.emit(' after');
        turn();
        expect(second.outputs).toEqual([
            { offset: 5, text: ' meanwhile' },
            { offset: 15, text: ' after' }
        ]);
        expect(first.outputs).toHaveLength(1);
    });

    test('an exit in between is told to the next one, with the last output', async () => {
        const first = new Daemon();
        await start(first);
        const pty = adapter.spawned[0]!;
        host.disconnect(first);
        pty.emit('bye');
        pty.exit(3);

        const second = new Daemon();
        host.connect(second);
        expect(second.held[0]?.exitCode).toBe(3);
        host.receive(second, { type: 'follow', id: 1 });
        expect(second.outputs).toEqual([{ offset: 0, text: 'bye' }]);
        expect(second.messages.at(-1)).toEqual({ type: 'exit', id: 1, exitCode: 3 });
        host.receive(second, { type: 'forget', id: 1 });
        host.disconnect(second);
        expect(exited).toBe(true);
    });

    test('a second daemon is turned away while the first is there', async () => {
        const first = new Daemon();
        await start(first);
        const second = new Daemon();

        expect(host.connect(second)).toBe(false);
        expect(second.messages).toEqual([{ type: 'taken' }]);
        host.receive(second, { type: 'end' });
        expect(adapter.spawned[0]!.signals).toEqual([]);
    });

    test('output past what is kept loses its oldest part and never stops the process', async () => {
        const first = new Daemon();
        await start(first);
        host.disconnect(first);
        const pty = adapter.spawned[0]!;
        const mebibyte = 'x'.repeat(1024 * 1024);

        for (let i = 0; i < 6; i++) {
            pty.emit(mebibyte);
            turn();
        }

        const second = new Daemon();
        host.connect(second);
        expect(second.held[0]?.from).toBe(2 * 1024 * 1024);
        expect(pauses).toBe(0);
    });
});

describe('the end of a host', () => {
    test('processes no daemon comes back for are ended after ten minutes', async () => {
        const daemon = new Daemon();
        await start(daemon);
        host.disconnect(daemon);
        const pty = adapter.spawned[0]!;

        for (let i = 0; i < 19; i++) {
            timers.advance(30_000);
        }

        expect(pty.signals).toEqual([]);
        timers.advance(30_000);
        expect(pty.signals).toEqual(['SIGHUP']);
        await pty.exited;
        expect(exited).toBe(true);
    });

    test('a retired host stays for its last process and then goes, with a daemon still there', async () => {
        const daemon = new Daemon();
        await start(daemon);
        host.receive(daemon, { type: 'retire' });
        expect(exited).toBe(false);
        adapter.spawned[0]!.exit(0);
        host.receive(daemon, { type: 'forget', id: 1 });
        expect(exited).toBe(true);
    });

    test('an end reaches every process', async () => {
        const daemon = new Daemon();
        await start(daemon);
        host.receive(daemon, { type: 'end' });
        expect(adapter.spawned[0]!.signals).toEqual(['SIGHUP']);
        await adapter.spawned[0]!.exited;
        expect(exited).toBe(true);
    });
});
