import { describe, expect, test } from 'bun:test';
import { type InspectedGuest, type InspectorWindow, type InspectorWindowOptions, openInspectorWindow } from './inspector-window';

// A window on a display above and to the right of the main one, as a person with two screens has it.
const PROJECT_WINDOW = { getBounds: () => ({ x: 2311, y: -1191, width: 1440, height: 900 }) };

interface FakeGuest extends InspectedGuest {
    calls: string[];
    openTools(): void;
}

interface FakeWindow extends InspectorWindow {
    shown: number;
    options: InspectorWindowOptions<typeof PROJECT_WINDOW>;
    ready(): void;
}

function fakeGuest(): FakeGuest {
    const calls: string[] = [];
    let opened: (() => void) | null = null;
    return {
        calls,
        openTools: () => opened?.(),
        setDevToolsWebContents: () => calls.push('setDevToolsWebContents'),
        inspectElement: (x, y) => calls.push(`inspectElement ${x},${y}`),
        openDevTools: (options) => calls.push(`openDevTools ${options.mode}`),
        once: (_event, listener) => {
            opened = listener;
        }
    };
}

function fakeWindow(options: InspectorWindowOptions<typeof PROJECT_WINDOW>): FakeWindow {
    let ready: (() => void) | null = null;
    const window: FakeWindow = {
        shown: 0,
        options,
        ready: () => ready?.(),
        webContents: {} as Electron.WebContents,
        once: (_event, listener) => {
            ready = listener;
        },
        isDestroyed: () => false,
        isVisible: () => window.shown > 0,
        show: () => {
            window.shown += 1;
        }
    };
    return window;
}

describe('openInspectorWindow', () => {
    test('opens as a child of the window the page is in, hidden until the developer tools opened', () => {
        const guest = fakeGuest();
        const window = openInspectorWindow(guest, PROJECT_WINDOW, fakeWindow);
        expect(window.options.parent).toBe(PROJECT_WINDOW);
        expect(window.options.show).toBe(false);
        expect(guest.calls).toEqual(['setDevToolsWebContents', 'openDevTools detach']);
        expect(window.shown).toBe(0);
    });

    test('stands centered on the window the page is in, which Electron does not do for a child by itself', () => {
        const window = openInspectorWindow(fakeGuest(), PROJECT_WINDOW, fakeWindow);
        expect(window.options).toMatchObject({ x: 2551, y: -1061, width: 960, height: 640 });
    });

    test('cannot go full screen, so it stands in the Space of a full-screen Ruimte instead of opening one of its own', () => {
        expect(openInspectorWindow(fakeGuest(), PROJECT_WINDOW, fakeWindow).options.fullscreenable).toBe(false);
    });

    test('opens without a parent when the page is in no window', () => {
        const window = openInspectorWindow(fakeGuest(), null, fakeWindow);
        expect('parent' in window.options).toBe(false);
    });

    test('inspects the element a person pointed at', () => {
        const guest = fakeGuest();
        openInspectorWindow(guest, PROJECT_WINDOW, fakeWindow, { x: 4, y: 8 });
        expect(guest.calls).toEqual(['setDevToolsWebContents', 'inspectElement 4,8']);
    });

    test('shows once, on whichever comes first of the developer tools opening and the window being ready', () => {
        const guest = fakeGuest();
        const window = openInspectorWindow(guest, PROJECT_WINDOW, fakeWindow);
        guest.openTools();
        window.ready();
        expect(window.shown).toBe(1);
        const other = fakeGuest();
        const readyFirst = openInspectorWindow(other, PROJECT_WINDOW, fakeWindow);
        readyFirst.ready();
        other.openTools();
        expect(readyFirst.shown).toBe(1);
    });
});
