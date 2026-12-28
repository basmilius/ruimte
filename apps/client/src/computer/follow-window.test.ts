import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { ComputerFrame, ComputerView } from '@ruimte/contracts';
import { followWindow, type VideoPlayer } from '@/computer/follow-window';
import { TransportError, type Transport, type TransportStatus } from '@/transport-api/transport';

const PICTURE = { width: 1280, height: 800, scale: 2, title: 'Inbox', cursor: null, still: false };
const STILL: ComputerFrame = { locked: false, picture: { ...PICTURE, image: 'anBlZw==', stamp: 'a1' } };

/* A machine that films, or refuses to with the code a test names. */
class FakeMachine {
    readonly asked: Array<{ type: string; payload: Record<string, unknown> }> = [];
    refusal: string | null = null;
    private video: ((head: object, bytes: Uint8Array) => void) | null = null;
    private view: ((view: ComputerView) => void) | null = null;
    private status: ((status: TransportStatus) => void) | null = null;

    readonly transport = {
        request: async (type: string, payload: Record<string, unknown>) => {
            this.asked.push({ type, payload });

            if (type === 'computer.watch' && this.refusal !== null) {
                throw new TransportError(this.refusal, 'refused');
            }

            return type === 'computer.frame' ? STILL : {};
        },
        on: (_event: string, handler: (view: ComputerView) => void) => {
            this.view = handler;

            return () => (this.view = null);
        },
        onLiveFrame: (_event: string, handler: (head: object, bytes: Uint8Array) => void) => {
            this.video = handler;

            return () => (this.video = null);
        },
        subscribeStatus: (handler: (status: TransportStatus) => void) => {
            this.status = handler;

            return () => (this.status = null);
        }
    } as unknown as Transport;

    get types(): string[] {
        return this.asked.map(({ type }) => type);
    }

    get watchId(): string {
        return this.asked.findLast(({ type }) => type === 'computer.watch')!.payload.watchId as string;
    }

    films(sequence: number, watchId = this.watchId): void {
        this.video?.({ watchId, sequence, width: 1280, height: 800, format: 'h264', keyFrame: sequence === 0 }, new Uint8Array([sequence]));
    }

    says(view: Omit<ComputerView, 'watchId'>): void {
        this.view?.({ ...view, watchId: this.watchId });
    }

    link(status: TransportStatus): void {
        this.status?.(status);
    }
}

async function settled(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

async function pass(ms: number): Promise<void> {
    jest.advanceTimersByTime(ms);
    await settled();
}

function follow(machine: FakeMachine, options: { video?: boolean } = {}) {
    const leaving = new AbortController();
    const frames: ComputerFrame[] = [];
    const played: number[] = [];
    let fail: () => void = () => undefined;
    let pictures = 0;
    let closed = 0;

    const player = (failed: () => void): VideoPlayer => {
        fail = failed;

        return { push: (frame) => played.push(frame.sequence), close: () => (closed += 1) };
    };

    void followWindow({
        transport: machine.transport,
        nodeId: 'chat-1',
        width: 1280,
        signal: leaving.signal,
        player: options.video === false ? null : player,
        onFrame: (frame) => frames.push(frame),
        onPictures: () => (pictures += 1)
    });

    return { leave: () => leaving.abort(), fail: () => fail(), frames, played, pictures: () => pictures, closed: () => closed };
}

describe('following the window an agent works in', () => {
    let restore: () => void;
    let visibility: DocumentVisibilityState = 'visible';

    beforeEach(() => {
        jest.useFakeTimers();
        visibility = 'visible';
        const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
        const page = Object.defineProperty(new EventTarget(), 'visibilityState', { get: () => visibility });
        Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
        restore = () => (before ? Object.defineProperty(globalThis, 'document', before) : Reflect.deleteProperty(globalThis, 'document'));
    });

    afterEach(() => {
        restore();
        jest.useRealTimers();
    });

    test('plays the video of its own watch and asks for no pictures, until somebody stops looking', async () => {
        const machine = new FakeMachine();
        const watch = follow(machine);
        await settled();
        machine.says({ locked: false, picture: PICTURE });
        machine.films(0);
        machine.films(7, 'another');
        machine.films(1);
        await pass(5_000);

        expect(watch.played).toEqual([0, 1]);
        expect(watch.frames).toEqual([{ locked: false, picture: { ...PICTURE, image: null, stamp: '' } }]);
        expect(machine.types).toEqual(['computer.watch']);

        watch.leave();
        await settled();
        expect(machine.asked.at(-1)).toEqual({ type: 'computer.unwatch', payload: { watchId: machine.watchId } });
        expect(watch.closed()).toBe(1);
        await pass(5_000);
        expect(machine.types).toEqual(['computer.watch', 'computer.unwatch']);
    });

    test('leaves the machine alone while the window is hidden', async () => {
        const machine = new FakeMachine();
        const watch = follow(machine);
        await settled();
        visibility = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
        await settled();
        await pass(3_000);
        expect(machine.types).toEqual(['computer.watch', 'computer.unwatch']);

        visibility = 'visible';
        await pass(1_000);
        expect(machine.types.at(-1)).toBe('computer.watch');
        watch.leave();
    });

    test('watches again after the machine stopped filming or the link closed', async () => {
        const machine = new FakeMachine();
        const watch = follow(machine);

        for (const end of [() => machine.says({ locked: false, picture: null, ended: true }), () => machine.link('connecting')]) {
            await settled();
            const before = machine.watchId;
            end();
            await settled();
            await pass(1_000);
            expect(machine.watchId).not.toBe(before);
        }

        watch.leave();
    });

    test('goes on in pictures where the machine cannot film or the page cannot play', async () => {
        const refusing = new FakeMachine();
        refusing.refusal = 'helper-error';
        const first = follow(refusing);
        await settled();
        await pass(200);
        expect(refusing.types.filter((type) => type !== 'computer.unwatch')).toEqual(['computer.watch', 'computer.frame', 'computer.frame']);
        expect(refusing.asked.at(-1)!.payload).toMatchObject({ since: 'a1' });
        expect(first.pictures()).toBe(1);
        first.leave();

        const broken = new FakeMachine();
        const second = follow(broken);
        await settled();
        second.fail();
        await settled();
        expect(broken.types).toEqual(['computer.watch', 'computer.unwatch', 'computer.frame']);
        second.leave();

        const older = new FakeMachine();
        follow(older, { video: false }).leave();
        await settled();
        expect(older.types).toEqual(['computer.frame']);
    });

    test('looks at the machine once a second while no agent is at work, and films as soon as one is', async () => {
        const machine = new FakeMachine();
        machine.refusal = 'computer-not-at-work';
        const watch = follow(machine);
        await settled();
        expect(machine.types).toContain('computer.frame');
        machine.refusal = null;
        await pass(1_000);
        machine.films(0);
        expect(watch.played).toEqual([0]);
        expect(watch.pictures()).toBe(0);
        watch.leave();
    });
});
