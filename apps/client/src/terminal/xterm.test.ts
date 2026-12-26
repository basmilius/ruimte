import { describe, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { Terminal } from '@xterm/xterm';
import { bindTerminalKeys } from './xterm';

type KeyHandler = (event: KeyboardEvent) => boolean;

function bind(keys: Partial<Parameters<typeof bindTerminalKeys>[1]>): KeyHandler {
    let handler: KeyHandler | null = null;
    const term = { element: undefined, modes: {}, attachCustomKeyEventHandler: (next: KeyHandler) => (handler = next) } as unknown as Terminal;
    bindTerminalKeys(term, { write: () => {}, clear: () => {}, leaves: false, ...keys });
    return handler!;
}

function findKey(): KeyboardEvent & { prevented: boolean } {
    const apple = isApplePlatform();
    const event = {
        type: 'keydown',
        key: apple ? 'f' : 'F',
        code: 'KeyF',
        metaKey: apple,
        ctrlKey: !apple,
        shiftKey: !apple,
        altKey: false,
        prevented: false,
        preventDefault: () => (event.prevented = true),
        stopPropagation: () => {}
    };
    return event as unknown as KeyboardEvent & { prevented: boolean };
}

function clearKey(): KeyboardEvent & { prevented: boolean } {
    return Object.assign(findKey(), { key: isApplePlatform() ? 'k' : 'K', code: 'KeyK' });
}

describe('the clear key of a terminal', () => {
    test('clears and is neither written nor passed on', () => {
        let cleared = 0;
        const event = clearKey();

        expect(bind({ clear: () => cleared++ })(event)).toBe(false);
        expect(cleared).toBe(1);
        expect(event.prevented).toBe(true);
    });

    test('stays with the program in a terminal that has nothing to clear', () => {
        const event = clearKey();

        expect(bind({ clear: undefined })(event)).toBe(true);
        expect(event.prevented).toBe(false);
    });
});

describe('Shift+Enter in a terminal', () => {
    test.each([
        ['is written as the newline of an agent CLI', {}, false, ['\x1b\r']],
        ['stays a return for a launch', { plainEnter: true }, true, []]
    ])('%s', (_case, keys, passedOn, expected) => {
        const written: string[] = [];
        const event = Object.assign(findKey(), { key: 'Enter', code: 'Enter', metaKey: false, ctrlKey: false, shiftKey: true });

        expect(bind({ write: (data) => written.push(data), ...keys })(event)).toBe(passedOn);
        expect(written).toEqual(expected);
    });
});

describe('the find key of a terminal', () => {
    test('opens the bar and is neither written nor passed on', () => {
        let opened = 0;
        const handler = bind({ find: () => opened++ });
        const event = findKey();

        expect(handler(event)).toBe(false);
        expect(opened).toBe(1);
        expect(event.prevented).toBe(true);
    });

    test('stays with the program in a terminal that has no bar', () => {
        const event = findKey();

        expect(bind({})(event)).toBe(true);
        expect(event.prevented).toBe(false);
    });
});
