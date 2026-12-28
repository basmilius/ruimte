import { afterEach, beforeEach, expect, test } from 'bun:test';
import { isApplePlatform } from '@adecore/ui';
import type { BrowserInput, ProjectView } from '@ruimte/contracts';
import { act } from 'react';
import { useUi } from '@/state/ui';
import { MOD, mount, until, type Mounted } from '../../testing/dom';
import { FakeMachine } from '../../testing/fake-machine';
import { openFakeWorkspace, type FakeWorkspace } from '../../testing/fake-workspace';

const PAGE: ProjectView = { kind: 'browser', id: 'page', name: 'Docs', url: 'https://example.com/' };

let machine: FakeMachine;
let workspace: FakeWorkspace;
let page: Mounted;

function screen(): HTMLCanvasElement | null {
    return page.host.querySelector<HTMLCanvasElement>('canvas[aria-label="Remote web page"]');
}

function inputs(): BrowserInput[] {
    return machine.requests('browser.input').map((request) => request.input);
}

/* `at` is the event's own clock in milliseconds, so how fast the test runs decides no double click. */
async function pointer(type: string, init: PointerEventInit, at = 1_000): Promise<void> {
    const event = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX: 40, clientY: 40, ...init });
    Object.defineProperty(event, 'timeStamp', { value: at });

    await act(async () => {
        screen()!.dispatchEvent(event);
    });
}

beforeEach(async () => {
    machine = new FakeMachine();
    // Never open, so nothing asks for the stream of a machine that is not there.
    machine.answer('browser.open', () => new Promise<never>(() => undefined));
    machine.answer('browser.input', () => ({}) as never);
    workspace = await openFakeWorkspace(machine, { views: [PAGE] }, { activeViewId: PAGE.id, views: {} });
    page = mount();
    await page.renderApp();
    await until(() => screen() !== null);
    Object.assign(screen()!, { setPointerCapture() {}, releasePointerCapture() {} });
    await act(async () => screen()!.focus());
});

afterEach(async () => {
    await page.unmount();
    workspace.close();
});

test("the paste chord is left to the browser, whose paste brings this person's text to the page", async () => {
    const chord = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true, cancelable: true, ...MOD });
    const typed = new KeyboardEvent('keydown', { key: 'v', code: 'KeyV', bubbles: true, cancelable: true });
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', 'héllo 👋');

    await act(async () => {
        screen()!.dispatchEvent(chord);
        screen()!.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        screen()!.dispatchEvent(typed);
    });

    expect(chord.defaultPrevented).toBe(false);
    expect(typed.defaultPrevented).toBe(true);
    expect(inputs()).toMatchObject([
        { kind: 'text', text: 'héllo 👋' },
        { kind: 'key', phase: 'down', key: 'v' }
    ]);
});

function key(type: 'keydown' | 'keyup', name: string, code: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
    return new KeyboardEvent(type, { key: name, code, bubbles: true, cancelable: true, ...modifiers });
}

async function dispatch(event: KeyboardEvent): Promise<void> {
    await act(async () => {
        screen()!.dispatchEvent(event);
    });
}

test('a shortcut the app takes runs there and never reaches the page, not even its release', async () => {
    await dispatch(key('keydown', 'k', 'KeyK', MOD));
    await dispatch(key('keyup', 'k', 'KeyK', MOD));

    expect(useUi.getState().paletteOpen).toBe(true);
    expect(inputs()).toEqual([]);
    useUi.setState({ paletteOpen: false });
});

test('the page gets what it edits with, and a shortcut the app does nothing with', async () => {
    const pressed = [
        key('keydown', 'a', 'KeyA', MOD),
        key('keydown', 'z', 'KeyZ', MOD),
        key('keydown', 'j', 'KeyJ', MOD),
        key('keydown', 'Backspace', 'Backspace')
    ];

    for (const event of pressed) {
        await dispatch(event);
    }

    await dispatch(key('keyup', 'Backspace', 'Backspace'));

    expect(inputs().map((input) => (input.kind === 'key' ? `${input.key} ${input.phase}` : input.kind))).toEqual([
        'a down',
        'z down',
        'j down',
        'Backspace down',
        'Backspace up'
    ]);
    expect(pressed.every((event) => event.defaultPrevented)).toBe(true);
});

test("Escape is the page's, and the leave shortcut of a terminal is the window's", async () => {
    const heard: string[] = [];
    const listen = (event: KeyboardEvent): void => void heard.push(event.key);
    window.addEventListener('keydown', listen);

    try {
        await dispatch(key('keydown', 'Escape', 'Escape'));
        expect(heard).toEqual([]);
        expect(inputs()).toHaveLength(1);

        await dispatch(key('keydown', 'Escape', 'Escape', isApplePlatform() ? { metaKey: true } : { ctrlKey: true, shiftKey: true }));
        expect(heard).toEqual(['Escape']);
        expect(inputs()).toHaveLength(1);
    } finally {
        window.removeEventListener('keydown', listen);
    }
});

test('the second press of a double click says so', async () => {
    for (const at of [1_000, 1_200, 2_000]) {
        await pointer('pointerdown', { buttons: 1 }, at);
        await pointer('pointerup', { buttons: 0 }, at + 50);
    }

    expect(inputs()).toMatchObject([
        { phase: 'down', clickCount: 1 },
        { phase: 'up', clickCount: 1 },
        { phase: 'down', clickCount: 2 },
        { phase: 'up', clickCount: 2 },
        { phase: 'down', clickCount: 1 },
        { phase: 'up', clickCount: 1 }
    ]);
});

test('a drag ends with the release, after the last move, and keeps the button the DOM names', async () => {
    await pointer('pointerdown', { button: 2, buttons: 2 });
    await act(async () => {
        for (const [type, clientX, buttons] of [
            ['pointermove', 90, 2],
            ['pointerup', 90, 0]
        ] as const) {
            screen()!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, clientX, clientY: 40, button: 2, buttons }));
        }
    });

    expect(inputs()).toMatchObject([
        { phase: 'down', button: 'right', buttons: 2 },
        { phase: 'move', buttons: 2 },
        { phase: 'up', button: 'right', buttons: 0 }
    ]);
});
