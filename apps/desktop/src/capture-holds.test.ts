import { describe, expect, test } from 'bun:test';
import type { CaptureHoldAnswer } from '@ruimte/desktop-bridge';
import { CaptureHolds, captureQuestion } from './capture-holds';

function holdsWith(answer: CaptureHoldAnswer | null) {
    const asked: boolean[] = [];
    const told: [number, CaptureHoldAnswer][] = [];
    let expire: () => void = () => undefined;

    const holds = new CaptureHolds({
        ask: async (recording) => {
            asked.push(recording);

            return answer;
        },
        tell: (windowId, how) => told.push([windowId, how]),
        later: (run) => {
            expire = run;

            return () => undefined;
        }
    });

    return { holds, asked, told, expire: () => expire() };
}

async function turns(): Promise<void> {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

describe('a quit while windows hold a recording', () => {
    test('asks nothing when none does', async () => {
        const run = holdsWith('save');

        expect(await run.holds.settle()).toBe(true);
        expect(run.asked).toEqual([]);
    });

    test('goes on only once every window saved', async () => {
        const run = holdsWith('save');
        run.holds.set(1, 'recording');
        run.holds.set(2, 'recording');
        const answers: boolean[] = [];
        void run.holds.settle().then((free) => answers.push(free));
        await turns();

        expect(run.told).toEqual([
            [1, 'save'],
            [2, 'save']
        ]);

        run.holds.set(1, null);
        await turns();
        expect(answers).toEqual([]);

        run.holds.set(2, null);
        await turns();
        expect(answers).toEqual([true]);
    });

    test('is called off when the person cancels, a save fails or a window never answers', async () => {
        const canceled = holdsWith(null);
        canceled.holds.set(1, 'recording');
        expect(await canceled.holds.settle()).toBe(false);
        expect(canceled.told).toEqual([]);

        const failed = holdsWith('save');
        failed.holds.set(1, 'recording');
        const failing = failed.holds.settle();
        await turns();
        failed.holds.set(1, 'unsaved');
        expect(await failing).toBe(false);

        const silent = holdsWith('save');
        silent.holds.set(1, 'recording');
        const waiting = silent.holds.settle();
        await turns();
        silent.expire();
        expect(await waiting).toBe(false);
    });

    test('saves again what could not be saved before, beside a running recording', async () => {
        const run = holdsWith('save');
        run.holds.set(1, 'unsaved');
        run.holds.set(2, 'recording');
        const answer = run.holds.settle();
        await turns();
        // The running one is done before the other window says it tries again.
        run.holds.set(2, null);
        run.holds.set(1, 'recording');
        run.holds.set(1, null);

        expect(await answer).toBe(true);
    });

    test('goes on without a window that never answers a discard', async () => {
        const run = holdsWith('discard');
        run.holds.set(1, 'recording');
        const answer = run.holds.settle();
        await turns();
        run.expire();

        expect(await answer).toBe(true);
        expect(await run.holds.settle()).toBe(true);
        expect(run.asked).toHaveLength(1);
    });

    test('offers only to discard what could not be saved, and asks once for two quits', async () => {
        const run = holdsWith('discard');
        run.holds.set(1, 'unsaved');
        const both = [run.holds.settle(), run.holds.settle()];
        await turns();
        run.holds.set(1, null);

        expect(await Promise.all(both)).toEqual([true, true]);
        expect(run.asked).toEqual([false]);
        expect(captureQuestion(false, 'en').answers).toEqual([null, 'discard']);
        expect(captureQuestion(true, 'nl-NL').buttons).toEqual(['Opslaan en afsluiten', 'Weggooien en afsluiten', 'Annuleren']);
    });
});
