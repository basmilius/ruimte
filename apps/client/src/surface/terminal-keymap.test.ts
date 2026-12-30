import { afterEach, describe, expect, test } from 'bun:test';
import { shortcut as shortcutOf, type KeyLike, type Shortcut } from '@adecore/ui';
import { VIEW_SHORTCUTS } from '@/surface/canvas/shortcuts';
import { DEFAULT_KEYS } from '@/surface/default-keys';
import { rebind, removeOverrideOf } from '@/surface/shortcut-overrides';
import {
    isAppShortcut,
    isClearShortcut,
    isComposerShortcut,
    isLeaveNodeShortcut,
    isShellShortcut,
    isTerminalFindShortcut,
    isTerminalPaste,
    macMotionSequence,
    shellShortcuts
} from './terminal-keymap.ts';

function shortcut(key: string, modifiers: Partial<Omit<KeyLike, 'key'>> = {}): KeyLike {
    return {
        key,
        code: '',
        metaKey: false,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
        ...modifiers
    };
}

describe('macMotionSequence', () => {
    test.each<[string, KeyLike, boolean, string | null]>([
        ['Cmd+Left is the start of the line', shortcut('ArrowLeft', { metaKey: true }), false, '\x1b[H'],
        ['Cmd+Right is the end of the line', shortcut('ArrowRight', { metaKey: true }), false, '\x1b[F'],
        ['the application cursor keys mode takes the SS3 form of Home', shortcut('ArrowLeft', { metaKey: true }), true, '\x1bOH'],
        ['the application cursor keys mode takes the SS3 form of End', shortcut('ArrowRight', { metaKey: true }), true, '\x1bOF'],
        ['Option+Left is a word back, in either mode', shortcut('ArrowLeft', { altKey: true }), true, '\x1bb'],
        ['Option+Right is a word forward', shortcut('ArrowRight', { altKey: true }), false, '\x1bf'],
        ['Cmd+Backspace kills the line backwards', shortcut('Backspace', { metaKey: true }), true, '\x15'],
        ['Shift rides along, so a selection shortcut still moves the cursor', shortcut('ArrowLeft', { metaKey: true, shiftKey: true }), false, '\x1b[H'],
        ['a bare key belongs to xterm', shortcut('ArrowLeft'), false, null],
        ['Cmd with another key belongs to xterm', shortcut('ArrowUp', { metaKey: true }), false, null],
        ['Cmd with Option belongs to xterm', shortcut('ArrowLeft', { metaKey: true, altKey: true }), false, null],
        ['Ctrl in the shortcut belongs to xterm', shortcut('ArrowLeft', { metaKey: true, ctrlKey: true }), false, null]
    ])('%s', (_name, event, applicationCursorKeys, expected) => {
        expect(macMotionSequence(event, applicationCursorKeys)).toBe(expected);
    });
});

describe('the keys that differ per platform on purpose', () => {
    test('leave, clear and find are Cmd on macOS and Ctrl+Shift elsewhere, so readline and the Start menu keep Ctrl', () => {
        expect(isLeaveNodeShortcut(shortcut('Escape', { metaKey: true }), true)).toBe(true);
        expect(isLeaveNodeShortcut(shortcut('Escape', { ctrlKey: true, shiftKey: true }), false)).toBe(true);
        expect(isLeaveNodeShortcut(shortcut('Escape', { ctrlKey: true }), false)).toBe(false);
        expect(isClearShortcut(shortcut('k', { code: 'KeyK', metaKey: true }), true)).toBe(true);
        expect(isClearShortcut(shortcut('K', { code: 'KeyK', ctrlKey: true, shiftKey: true }), false)).toBe(true);
        expect(isClearShortcut(shortcut('k', { code: 'KeyK', ctrlKey: true }), false)).toBe(false);
        expect(isTerminalFindShortcut(shortcut('f', { code: 'KeyF', metaKey: true }), true)).toBe(true);
        expect(isTerminalFindShortcut(shortcut('F', { code: 'KeyF', ctrlKey: true, shiftKey: true }), false)).toBe(true);
        expect(isTerminalFindShortcut(shortcut('f', { code: 'KeyF', ctrlKey: true }), false)).toBe(false);
    });
});

describe('isAppShortcut', () => {
    const key = (code: string, modifiers: Partial<Omit<KeyLike, 'key'>> = {}): KeyLike => shortcut('', { code, ...modifiers });

    test('everything else in a terminal belongs to the program', () => {
        expect(isAppShortcut(key('KeyK', { metaKey: true }), true)).toBe(false);
        expect(isAppShortcut(key('KeyZ', { metaKey: true }), true)).toBe(false);
        expect(isAppShortcut(key('KeyA', { metaKey: true }), true)).toBe(false);
        expect(isAppShortcut(key('Digit0', { metaKey: true }), true)).toBe(false);
        expect(isAppShortcut(key('Digit1'), true)).toBe(false);
        expect(isAppShortcut(key('KeyT', { metaKey: true, shiftKey: true }), true)).toBe(false);
    });
});

describe('isShellShortcut', () => {
    const key = (code: string, modifiers: Partial<Omit<KeyLike, 'key'>> = {}): KeyLike => shortcut('', { code, ...modifiers });

    test('a text field that stops its own keys still hands back every app shortcut', () => {
        expect(isShellShortcut(key('Digit1', { metaKey: true }), true)).toBe(true);
        expect(isShellShortcut(key('Digit9', { metaKey: true }), true)).toBe(true);
        expect(isShellShortcut(key('BracketRight', { metaKey: true, shiftKey: true }), true)).toBe(true);
        expect(isShellShortcut(key('Digit1', { ctrlKey: true }), false)).toBe(true);
    });

    test("the palette, find in files and the find bar are the app's here, unlike in a terminal", () => {
        expect(isShellShortcut(key('KeyK', { metaKey: true }), true)).toBe(true);
        expect(isShellShortcut(key('KeyF', { metaKey: true, shiftKey: true }), true)).toBe(true);
        expect(isShellShortcut(key('KeyF', { metaKey: true }), true)).toBe(true);
        expect(isAppShortcut(key('KeyK', { metaKey: true }), true)).toBe(false);
        expect(isAppShortcut(key('KeyF', { metaKey: true }), true)).toBe(false);
    });

    test('the shortcuts the composer answers itself stay in the composer', () => {
        expect(isShellShortcut(key('KeyS', { metaKey: true }), true)).toBe(false);
        expect(isShellShortcut(key('KeyK', { metaKey: true, altKey: true }), true)).toBe(false);
        expect(isShellShortcut(key('Enter', { metaKey: true }), true)).toBe(false);
    });
});

describe('isComposerShortcut', () => {
    test('hands back what every text field does and the reasoning effort keys, which a terminal and the file editor keep', () => {
        expect(isComposerShortcut(shortcut('k', { code: 'KeyK', metaKey: true }), true)).toBe(true);
        expect(isComposerShortcut(shortcut('s', { code: 'KeyS', metaKey: true }), true)).toBe(false);
        expect(isComposerShortcut(shortcut('>', { code: 'Period', metaKey: true, shiftKey: true }), true)).toBe(true);
        expect(isShellShortcut(shortcut('>', { code: 'Period', metaKey: true, shiftKey: true }), true)).toBe(false);
        expect(isAppShortcut(shortcut('>', { code: 'Period', metaKey: true, shiftKey: true }), true)).toBe(false);
    });

    test('hands back the way Home on every platform, whose keys organize imports in the file editor off macOS', () => {
        for (const apple of [true, false]) {
            const home = eventFor(DEFAULT_KEYS.home, apple);
            expect(isComposerShortcut(home, apple)).toBe(true);
            expect(isAppShortcut(home, apple)).toBe(true);
            expect(isShellShortcut(home, apple)).toBe(apple);
        }
    });

    test('keeps Alt+Up and Alt+Down, which recall earlier prompts there instead of stepping between messages', () => {
        expect(isComposerShortcut(shortcut('ArrowUp', { code: 'ArrowUp', altKey: true }), true)).toBe(false);
        expect(isComposerShortcut(shortcut('ArrowDown', { code: 'ArrowDown', altKey: true }), false)).toBe(false);
    });
});

function eventFor(target: Shortcut, apple: boolean): KeyLike {
    const code = /^[A-Z]$/.test(target.key)
        ? `Key${target.key}`
        : /^[0-9]$/.test(target.key)
          ? `Digit${target.key}`
          : (({ ',': 'Comma', ';': 'Semicolon', '.': 'Period', '\\': 'Backslash', '[': 'BracketLeft', ']': 'BracketRight' } as Record<string, string>)[
                target.key
            ] ?? target.key);
    return {
        key: target.key,
        code,
        metaKey: target.meta || (target.mod && apple),
        ctrlKey: target.ctrl || (target.mod && !apple),
        altKey: target.alt,
        shiftKey: target.shift
    };
}

describe('what a terminal hands back', () => {
    /* The canvas answers these from anywhere, a focused node included, so a terminal that ate one
       would leave the keyboard with no way to another view or cell. */
    const windowWide = [
        ...VIEW_SHORTCUTS,
        DEFAULT_KEYS['view-new'],
        DEFAULT_KEYS['split-right'],
        DEFAULT_KEYS['split-down'],
        DEFAULT_KEYS['close-cell'],
        DEFAULT_KEYS['view-previous'],
        DEFAULT_KEYS['view-next'],
        DEFAULT_KEYS['panel-toggle'],
        DEFAULT_KEYS.prompts,
        DEFAULT_KEYS['attention-queue'],
        DEFAULT_KEYS['focus-left'],
        DEFAULT_KEYS['focus-right'],
        DEFAULT_KEYS['focus-up'],
        DEFAULT_KEYS['focus-down'],
        DEFAULT_KEYS.home
    ];
    const kept = [
        DEFAULT_KEYS['close-cell'],
        DEFAULT_KEYS['view-new'],
        DEFAULT_KEYS['split-right'],
        DEFAULT_KEYS.sidebar,
        DEFAULT_KEYS['camera-back'],
        DEFAULT_KEYS['camera-forward']
    ];

    /* What a text field hands back on top of what a terminal does. */
    const textFieldOnly = [DEFAULT_KEYS.palette, DEFAULT_KEYS['find-in-files'], DEFAULT_KEYS.find];

    test('on macOS every shortcut the canvas answers from inside a node reaches the app', () => {
        for (const target of windowWide) {
            expect(isAppShortcut(eventFor(target, true), true)).toBe(true);
        }
    });

    test('on macOS a terminal keeps only the palette and the find keys of what a text field hands back', () => {
        for (const target of shellShortcuts(true)) {
            expect(isAppShortcut(eventFor(target, true), true)).toBe(!textFieldOnly.includes(target));
        }
    });

    test('off macOS Ctrl+W, Ctrl+T, Ctrl+\\, Ctrl+B and Ctrl+Alt+[ ] stay with the program too', () => {
        for (const target of shellShortcuts(true)) {
            expect(isAppShortcut(eventFor(target, false), false)).toBe(!kept.includes(target) && !textFieldOnly.includes(target));
        }
    });

    test('a text field without a program behind it hands Ctrl+W, Ctrl+T and Ctrl+\\ back off macOS', () => {
        expect(isShellShortcut(eventFor(DEFAULT_KEYS['close-cell'], false), false)).toBe(true);
        expect(isShellShortcut(eventFor(DEFAULT_KEYS['view-new'], false), false)).toBe(true);
        expect(isShellShortcut(eventFor(DEFAULT_KEYS['split-right'], false), false)).toBe(true);
        expect(isShellShortcut(eventFor(DEFAULT_KEYS.sidebar, false), false)).toBe(false);
    });
});

describe('what a terminal hands back after a rebind', () => {
    const chord = shortcutOf('Mod+Alt+Y');

    afterEach(() => {
        removeOverrideOf(['split-right', 'sidebar', 'palette', 'chat-effort-up']);
    });

    test('is the new key, and no longer the old one', () => {
        rebind('split-right', chord);

        expect(isAppShortcut(eventFor(chord, true), true)).toBe(true);
        expect(isAppShortcut(eventFor(DEFAULT_KEYS['split-right'], true), true)).toBe(false);
    });

    test('keeps a Ctrl key of the program only while the row holds its default', () => {
        const ctrlKey = shortcutOf('Ctrl+Alt+Y');

        expect(isAppShortcut(eventFor(DEFAULT_KEYS['split-right'], false), false)).toBe(false);

        rebind('split-right', ctrlKey);

        expect(isAppShortcut(eventFor(ctrlKey, false), false)).toBe(true);
    });

    test('hands the sidebar back to a text field off macOS once its key is changed', () => {
        rebind('sidebar', chord);

        expect(isShellShortcut(eventFor(chord, false), false)).toBe(true);
    });

    test('follows the palette and the effort keys of a composer', () => {
        const effort = shortcutOf('Mod+Alt+U');

        rebind('palette', chord);
        rebind('chat-effort-up', effort);

        expect(isShellShortcut(eventFor(chord, true), true)).toBe(true);
        expect(isShellShortcut(eventFor(DEFAULT_KEYS.palette, true), true)).toBe(false);
        expect(isComposerShortcut(eventFor(effort, true), true)).toBe(true);
        expect(isComposerShortcut(eventFor(DEFAULT_KEYS['chat-effort-up'], true), true)).toBe(false);
    });
});

describe('isTerminalPaste', () => {
    test('off macOS only a plain Ctrl+V pastes instead of writing ^V, and macOS keeps Ctrl+V for the program', () => {
        expect(isTerminalPaste(shortcut('V', { code: 'KeyV', ctrlKey: true }), false)).toBe(true);
        expect(isTerminalPaste(shortcut('v', { code: 'KeyV', ctrlKey: true }), true)).toBe(false);
        expect(isTerminalPaste(shortcut('V', { code: 'KeyV', ctrlKey: true, shiftKey: true }), false)).toBe(false);
        expect(isTerminalPaste(shortcut('v', { code: 'KeyV' }), false)).toBe(false);
        expect(isTerminalPaste(shortcut('k', { code: 'KeyV', ctrlKey: true }), false)).toBe(false);
    });
});
