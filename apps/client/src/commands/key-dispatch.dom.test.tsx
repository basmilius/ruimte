import { describe, expect, test } from 'bun:test';
import type { KeyLike } from '@adecore/ui';
import { behaviorOf, type KeyPress } from '@/commands/behavior';
import { commandForKey } from '@/commands/registry';
import { useUi } from '@/state/ui';

function key(patch: Partial<KeyLike>): KeyLike {
    return { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: '', code: '', ...patch };
}

function windowKey(patch: Partial<KeyLike>, apple: boolean): string | null {
    return commandForKey('window', key(patch), apple);
}

function pressOn(target: EventTarget | null, apple: boolean): KeyPress {
    const event = new KeyboardEvent('keydown', { cancelable: true });
    Object.defineProperty(event, 'target', { value: target });

    return { event, apple, onCanvas: () => false, is: () => false };
}

describe('the keys of the window', () => {
    // Which row has which key is the command table's (command-table.test.ts); these are the rules of reading a press.
    test('the modifier is strict: Meta on macOS and Ctrl elsewhere, and no other', () => {
        expect(windowKey({ metaKey: true, key: 'k', code: 'KeyK' }, true)).toBe('palette');
        expect(windowKey({ ctrlKey: true, key: 'k', code: 'KeyK' }, false)).toBe('palette');
        expect(windowKey({ key: 'k', code: 'KeyK' }, true)).toBeNull();
        expect(windowKey({ ctrlKey: true, key: 'k', code: 'KeyK' }, true)).toBeNull();
        expect(windowKey({ metaKey: true, key: 'k', code: 'KeyK' }, false)).toBeNull();
        expect(windowKey({ metaKey: true, ctrlKey: true, key: 'k', code: 'KeyK' }, true)).toBeNull();
        expect(windowKey({ metaKey: true, altKey: true, key: 'k', code: 'KeyK' }, true)).toBeNull();
    });

    test('a new window opens only where the shell keeps windows', () => {
        const taken = behaviorOf('window-new')!.key!(pressOn(null, true));

        expect(taken).toBe(false);
    });

    test('off macOS Ctrl+B stays out of a node, where readline owns it', () => {
        const node = document.createElement('div');
        node.setAttribute('data-node-body', '');
        const inside = document.createElement('input');
        node.append(inside);
        document.body.append(node);
        try {
            const before = useUi.getState().sidebarOpen;
            const sidebar = behaviorOf('sidebar')!;

            expect(sidebar.key!(pressOn(inside, false))).toBe(false);
            expect(useUi.getState().sidebarOpen).toBe(before);
            expect(sidebar.key!(pressOn(inside, true))).toBe(true);
            expect(useUi.getState().sidebarOpen).toBe(!before);
            useUi.getState().setSidebarOpen(before);
        } finally {
            node.remove();
        }
    });

    test('Mod+F searches the settings while they are open, and is the canvas find otherwise', () => {
        const search = behaviorOf('settings-search')!;
        const open = useUi.getState().settings;
        useUi.getState().setSettings({ open: false });

        expect(commandForKey('window', key({ metaKey: true, key: 'f', code: 'KeyF' }), true)).toBe('settings-search');
        expect(search.key!(pressOn(null, true))).toBe(false);
        useUi.getState().setSettings({ open: true, searchAt: 0 });
        expect(search.key!(pressOn(null, true))).toBe(true);
        expect(useUi.getState().settings.searchAt).toBe(1);
        useUi.getState().setSettings(open);
    });
});
