import { describe, expect, test } from 'bun:test';
import { createVoiceShortcut } from './shortcut';

function setup(configured = true) {
    let phase = 'idle';
    let starts = 0;
    let stops = 0;
    const shortcut = createVoiceShortcut({
        available: () => configured,
        active: () => phase === 'connecting' || phase === 'listening',
        start: () => {
            starts++;
            phase = 'connecting';
        },
        stop: () => {
            stops++;
            phase = 'idle';
        }
    });
    return {
        shortcut,
        counts: () => ({ starts, stops }),
        phase: (next: string) => {
            phase = next;
        }
    };
}

function pressed(timeStamp: number, patch: Partial<Parameters<ReturnType<typeof createVoiceShortcut>['press']>[0]> = {}) {
    return { timeStamp, code: 'KeyM', repeat: false, metaKey: true, ctrlKey: false, shiftKey: true, altKey: false, ...patch };
}

function released(timeStamp: number, key = 'M', code = 'KeyM') {
    return { timeStamp, key, code };
}

describe('Voice Control shortcut', () => {
    test('a tap stays active and the next press stops', () => {
        const run = setup();
        expect(run.shortcut.press(pressed(0))).toBe(true);
        run.shortcut.release(released(399));
        expect(run.counts()).toEqual({ starts: 1, stops: 0 });
        run.shortcut.press(pressed(500));
        run.shortcut.release(released(1000));
        expect(run.counts()).toEqual({ starts: 1, stops: 1 });
    });

    test('holding stops on release even while still connecting', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.shortcut.release(released(400));
        expect(run.counts()).toEqual({ starts: 1, stops: 1 });
    });

    test('releasing a modifier first also ends a hold', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.phase('listening');
        run.shortcut.release(released(500, 'Meta', ''));
        run.shortcut.release(released(600));
        expect(run.counts()).toEqual({ starts: 1, stops: 1 });
    });

    test('a rebound chord ends its hold on its own key or its own modifier', () => {
        const chord = { code: 'KeyV', metaKey: false, shiftKey: false, altKey: true };

        for (const release of [released(500, 'v', 'KeyV'), released(500, 'Alt', 'AltLeft')]) {
            const run = setup();
            run.shortcut.press(pressed(0, chord));
            run.shortcut.release(released(450, 'Shift', 'ShiftLeft'));
            expect(run.counts()).toEqual({ starts: 1, stops: 0 });
            run.shortcut.release(release);
            expect(run.counts()).toEqual({ starts: 1, stops: 1 });
        }
    });

    test('repeats do not restart the timer or toggle the session', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.shortcut.press(pressed(300, { repeat: true }));
        run.shortcut.release(released(400));
        expect(run.counts()).toEqual({ starts: 1, stops: 1 });
    });

    test('unrelated releases leave the hold intact', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.shortcut.release(released(500, 'A', 'KeyA'));
        expect(run.counts().stops).toBe(0);
        run.shortcut.release(released(600));
        expect(run.counts().stops).toBe(1);
    });

    test('blur ends a pending hold but leaves a toggled session running', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.shortcut.blur();
        run.shortcut.release(released(500));
        expect(run.counts().stops).toBe(1);
        run.shortcut.press(pressed(600));
        run.shortcut.release(released(700));
        run.shortcut.blur();
        expect(run.counts()).toEqual({ starts: 2, stops: 1 });
    });

    test('an unconfigured shortcut passes through without starting', () => {
        const run = setup(false);
        expect(run.shortcut.press(pressed(0))).toBe(false);
        expect(run.counts()).toEqual({ starts: 0, stops: 0 });
    });

    test('release does not clear a connection error', () => {
        const run = setup();
        run.shortcut.press(pressed(0));
        run.phase('error');
        run.shortcut.release(released(500));
        expect(run.counts().stops).toBe(0);
    });
});
