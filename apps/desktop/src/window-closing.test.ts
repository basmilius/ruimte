import { describe, expect, test } from 'bun:test';
import { WindowClosing } from './window-closing';

function rig() {
    const told: number[] = [];
    const shown: number[] = [];
    const closed: number[] = [];
    const staying: number[] = [];
    const limits = new Set<() => void>();

    const closing = new WindowClosing({
        tell: (windowId) => void told.push(windowId),
        show: (windowId) => void shown.push(windowId),
        stays: (windowId) => void staying.push(windowId),
        later: (run) => {
            limits.add(run);

            return () => limits.delete(run);
        }
    });

    const close = (windowId: number): boolean => closing.mayClose(windowId, () => closed.push(windowId));

    return { closing, told, shown, closed, staying, close, expire: () => limits.forEach((run) => run()) };
}

async function turns(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

describe('a window that closes', () => {
    test('waits for its page, and closes once that saved', async () => {
        const { closing, told, closed, close } = rig();
        closing.take(1, 'ready');

        expect(close(1)).toBe(false);
        expect(told).toEqual([1]);
        await turns();
        expect(closed).toEqual([]);

        closing.take(1, 'close');
        await turns();
        expect(closed).toEqual([1]);
        expect(close(1)).toBe(true);
    });

    test('stays when the person stays, however long they take, and asks again at the next close', async () => {
        const { closing, told, shown, closed, close, expire } = rig();
        closing.take(1, 'ready');
        close(1);
        closing.take(1, 'asking');
        expire();
        closing.take(1, 'stay');
        await turns();

        expect(shown).toEqual([1]);
        expect(closed).toEqual([]);
        expect(close(1)).toBe(false);
        expect(told).toEqual([1, 1]);
    });

    test('is not held back by a page that does not listen, or one that hangs', async () => {
        const { closing, closed, close, expire } = rig();
        expect(close(1)).toBe(true);

        closing.take(2, 'ready');
        close(2);
        expire();
        await turns();
        expect(closed).toEqual([2]);
    });
});

describe('a quit', () => {
    test('asks every window before one closes, and lets each close after that', async () => {
        const { closing, told, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2]);
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'close');

        expect(await settled).toBe(true);
        expect(told).toEqual([1, 2]);
        expect([close(1), close(2)]).toEqual([true, true]);
    });

    test('asks a window that opened or came back while another one still answered', async () => {
        const { closing, told, close } = rig();
        const open = [1];
        closing.take(1, 'ready');
        const settled = closing.settle(() => [...open]);
        open.push(2);
        closing.take(2, 'ready');
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'close');

        expect(await settled).toBe(true);
        expect(told).toEqual([1, 2]);
        expect(close(2)).toBe(true);
    });

    test('that a person calls off in one window leaves the others to be asked again, and tells their pages', async () => {
        const { closing, staying, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2]);
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'stay');

        expect(await settled).toBe(false);
        expect(staying).toEqual([1, 2]);
        expect(close(1)).toBe(false);
    });

    test('tells no page that it stays when only its own recording held the close back', () => {
        const { closing, staying } = rig();
        closing.take(1, 'ready');
        closing.calledOff(1);

        expect(staying).toEqual([]);
    });
});

describe('a window that takes its yes back', () => {
    test('is asked again before the quit goes on', async () => {
        const { closing, told, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2]);
        closing.take(1, 'close');
        await turns();
        closing.take(1, 'ready');
        closing.take(2, 'close');
        await turns();
        expect(told).toEqual([1, 2, 1]);

        closing.take(1, 'stay');
        expect(await settled).toBe(false);
        expect(close(2)).toBe(false);
    });

    test('keeps the app open once two windows took theirs back by turns too often', async () => {
        const { closing, told, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2]);

        for (let i = 0; i < 20; i++) {
            const answering = told.at(-1)!;
            closing.take(answering === 1 ? 2 : 1, 'ready');
            closing.take(answering, 'close');
            await turns();
        }

        expect(await Promise.race([settled, Promise.resolve('still asking')])).toBe(false);
        expect(told).toHaveLength(10);
        expect([close(1), close(2)]).toEqual([false, false]);
    });

    test('is asked at its next close when the quit is called off meanwhile', async () => {
        const { closing, told, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2]);
        closing.take(1, 'close');
        await turns();
        closing.take(1, 'ready');
        closing.calledOff();
        closing.take(2, 'close');

        expect(await settled).toBe(false);
        expect(close(1)).toBe(false);
        expect(told).toEqual([1, 2, 1]);
    });

    test('is asked again when it closes after a quit that was let through', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        const settled = closing.settle(() => [1]);
        closing.take(1, 'close');
        await settled;
        closing.take(1, 'ready');

        expect(close(1)).toBe(false);
    });
});

describe('a restart a page asked for', () => {
    test('ends with that page, so the other window is asked again', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2], 1);
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'close');
        expect(await settled).toBe(true);

        closing.drop(1);

        expect(close(2)).toBe(false);
    });

    test('outlives another window that closes', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2], 1);
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'close');
        await settled;

        closing.drop(2);

        expect(close(1)).toBe(true);
    });

    test('approves nothing when its page goes while another window still answers', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2], 1);
        closing.take(1, 'close');
        await turns();

        closing.drop(1);
        closing.take(2, 'close');

        expect(await settled).toBe(false);
        expect(close(2)).toBe(false);
    });

    test('approves nothing when its page crashed and came back while a recording was saved', async () => {
        const { closing, told, close } = rig();
        const saved = Promise.withResolvers<boolean>();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(
            () => [2],
            1,
            () => saved.promise
        );

        closing.drop(1);
        closing.take(1, 'ready');
        saved.resolve(true);
        await turns();
        closing.take(2, 'close');

        expect(await settled).toBe(false);
        expect(told).toEqual([]);
        expect(close(2)).toBe(false);
    });

    test('stays off after a quit was called off, also when a window that was still asked says yes', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [2], 1);

        closing.calledOff();
        closing.take(2, 'close');

        expect(await settled).toBe(false);
        expect(close(2)).toBe(false);
    });

    test.each([
        ['the same window', 1],
        ['another window', 3]
    ])('gives way to a newer one from %s, and ends with that', async (_where, newer) => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        closing.take(3, 'ready');
        const first = closing.settle(() => [2], 1);
        const second = closing.settle(() => [2], newer);

        closing.drop(newer);
        closing.take(2, 'close');

        expect(await Promise.all([first, second])).toEqual([false, false]);
        expect(close(2)).toBe(false);
    });

    test('leaves the newer one alone when the page of the older one gives up', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        closing.take(3, 'ready');
        const first = closing.settle(() => [2], 1);
        const second = closing.settle(() => [2], 3);
        closing.gaveUp(1);
        closing.take(2, 'close');

        expect(await Promise.all([first, second])).toEqual([false, true]);
        expect(close(2)).toBe(true);
    });

    test('is refused during a quit, which goes on when that page goes', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const quit = closing.settle(() => [2]);
        const restart = closing.settle(() => [2], 1);

        closing.gaveUp(1);
        closing.drop(1);
        closing.take(2, 'close');

        expect(await Promise.all([quit, restart])).toEqual([true, false]);
        expect(close(2)).toBe(true);
    });

    test.each([
        ['kept a recording', async () => false],
        ['failed to settle a recording', () => Promise.reject(new Error('No dialog'))]
    ])('is open again after a quit that %s', async (_why, first) => {
        const { closing } = rig();
        closing.take(1, 'ready');
        await closing.settle(() => [1], null, first).catch(() => false);

        const settled = closing.settle(() => [1], 1);
        closing.take(1, 'close');

        expect(await settled).toBe(true);
    });

    test('hands the approval to a quit, which closes that window without asking the next one again', async () => {
        const { closing, close } = rig();
        closing.take(1, 'ready');
        closing.take(2, 'ready');
        const settled = closing.settle(() => [1, 2], 1);
        closing.take(1, 'close');
        await turns();
        closing.take(2, 'close');
        await settled;

        expect(await closing.settle(() => [1, 2])).toBe(true);
        closing.drop(1);

        expect(close(2)).toBe(true);
    });
});
