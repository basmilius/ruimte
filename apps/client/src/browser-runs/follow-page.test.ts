import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { followPage } from '@/browser-runs/follow-page';
import { TransportError, type Transport, type TransportStatus } from '@/transport-api/transport';

let asked: Array<{ type: string; watchId: string }>;
let refusal: string | null;
let frames: number[];
let film: (head: object, bytes: Uint8Array) => void;
let link: (status: TransportStatus) => void;
let leaving: AbortController;
let visibility: DocumentVisibilityState;
let restore: () => void;

const transport = {
    request: async (type: string, { watchId }: { watchId: string }) => {
        asked.push({ type, watchId });
        if (type === 'browserRun.watch' && refusal !== null) {
            throw new TransportError(refusal, 'refused');
        }
        return {};
    },
    onLiveFrame: (_event: string, handler: typeof film) => {
        film = handler;
        return () => undefined;
    },
    subscribeStatus: (handler: typeof link) => {
        link = handler;
        return () => undefined;
    }
} as unknown as Transport;

async function settled(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await Promise.resolve();
    }
}

function types(): string[] {
    return asked.map(({ type }) => type.replace('browserRun.', ''));
}

beforeEach(() => {
    jest.useFakeTimers();
    visibility = 'visible';
    const before = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const page = Object.defineProperty(new EventTarget(), 'visibilityState', { get: () => visibility });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: page });
    restore = () => (before ? Object.defineProperty(globalThis, 'document', before) : Reflect.deleteProperty(globalThis, 'document'));
    asked = [];
    frames = [];
    refusal = null;
    leaving = new AbortController();
});

afterEach(async () => {
    leaving.abort();
    // The watch takes its listener off the page before the page goes.
    await settled();
    restore();
    jest.useRealTimers();
});

function follow(): Promise<void> {
    return followPage({ transport, sessionId: 's1', page: 'chrome', width: 640, signal: leaving.signal, onFrame: ({ sequence }) => frames.push(sequence) });
}

test('takes the pictures of its own watch, and gives it back when nobody looks', async () => {
    void follow();
    await settled();
    const { watchId } = asked[0]!;
    film({ watchId, sequence: 1, width: 640, height: 400 }, new Uint8Array());
    film({ watchId: 'another', sequence: 2, width: 640, height: 400 }, new Uint8Array());
    expect(frames).toEqual([1]);

    leaving.abort();
    await settled();
    expect(asked.map((request) => [request.type, request.watchId])).toEqual([
        ['browserRun.watch', watchId],
        ['browserRun.unwatch', watchId]
    ]);
});

test('asks again for a page that is not there yet, and after the link came back', async () => {
    refusal = 'page-not-live';
    void follow();
    await settled();
    refusal = null;
    jest.advanceTimersByTime(1_000);
    await settled();
    expect(types()).toEqual(['watch', 'unwatch', 'watch']);

    link('closed');
    await settled();
    jest.advanceTimersByTime(1_000);
    await settled();
    expect(types()).toEqual(['watch', 'unwatch', 'watch', 'unwatch', 'watch']);
});

test('asks for nothing while the window is hidden', async () => {
    void follow();
    await settled();
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    await settled();
    jest.advanceTimersByTime(5_000);
    await settled();
    expect(types()).toEqual(['watch', 'unwatch']);

    visibility = 'visible';
    jest.advanceTimersByTime(1_000);
    await settled();
    expect(types()).toEqual(['watch', 'unwatch', 'watch']);
});

test('gives up on a machine that shows no pages', async () => {
    refusal = 'streaming-disabled';
    await follow();
    expect(types()).toEqual(['watch', 'unwatch']);
});
