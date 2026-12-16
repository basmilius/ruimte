import { describe, expect, test } from 'bun:test';
import { editFrameOf, runGuestEdit, type ScriptFrame } from './guest-edit';

interface FakeFrame extends ScriptFrame {
    calls: { code: string; userGesture?: boolean }[];
}

function fakeFrame(state: { destroyed?: boolean; detached?: boolean } = {}): FakeFrame {
    const calls: FakeFrame['calls'] = [];
    return {
        calls,
        detached: state.detached ?? false,
        isDestroyed: () => state.destroyed ?? false,
        executeJavaScript: (code, userGesture) => {
            calls.push({ code, userGesture });
            return Promise.resolve(true);
        }
    };
}

describe('runGuestEdit', () => {
    test.each([
        ['select-all', 'selectAll'],
        ['copy', 'copy']
    ] as const)('runs %s inside the guest frame as a gesture, whatever holds the focus', (edit, command) => {
        const frame = fakeFrame();
        runGuestEdit(frame, edit);
        expect(frame.calls).toEqual([{ code: `document.execCommand('${command}')`, userGesture: true }]);
    });

    test('a page that refuses the script is not an error', async () => {
        const frame: ScriptFrame = { detached: false, isDestroyed: () => false, executeJavaScript: () => Promise.reject(new Error('gone')) };
        expect(() => runGuestEdit(frame, 'copy')).not.toThrow();
        await Promise.resolve();
    });
});

describe('editFrameOf', () => {
    test('acts in the frame the right-click landed in, and in the main frame once that one left its page', () => {
        const clicked = fakeFrame();
        const main = fakeFrame();
        expect(editFrameOf(clicked, main)).toBe(clicked);
        expect(editFrameOf(undefined, main)).toBe(main);
        expect(editFrameOf(fakeFrame({ detached: true }), main)).toBe(main);
        expect(editFrameOf(fakeFrame({ destroyed: true }), main)).toBe(main);
    });
});
