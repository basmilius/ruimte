import { afterEach, beforeEach, expect, jest, spyOn, test } from 'bun:test';
import { VISUAL_HOST_PATH } from '@ruimte/csp';
import { FRAME_KEYS_METHOD, type FrameChord, type FrameKeyMessage } from '@ruimte/csp/frame-keys';
import { act } from 'react';
import { useAppShortcuts } from '@/shell/app-shortcuts';
import { PEEK_DELAY_MS, useUsagePeekShown } from '@/shell/usage-peek';
import { useWorkspaceShortcuts } from '@/shell/workspace-shortcuts';
import { useUi } from '@/state/ui';
import { MOD, mount, type Mounted } from '../../testing/dom';

let page: Mounted;

function Listener() {
    useAppShortcuts();
    useWorkspaceShortcuts();

    return null;
}

function openFrame(path: string) {
    const element = document.createElement('iframe');
    const source = {};

    Object.defineProperty(element, 'contentWindow', { value: source });
    Object.defineProperty(element, 'src', { value: new URL(path, location.href).href });
    page.host.append(element);

    /* Offers a port the way the host page does, or an agent's page that forges one. */
    const offer = () => {
        const chords: FrameChord[][] = [];
        const port = { onmessage: null as ((event: { data: FrameKeyMessage }) => void) | null, postMessage: (sent: FrameChord[]) => chords.push(sent) };
        const message = new MessageEvent('message', { data: { jsonrpc: '2.0', method: FRAME_KEYS_METHOD } });

        Object.defineProperties(message, { source: { value: source }, ports: { value: [port] } });
        window.dispatchEvent(message);

        return { chords, say: (data: FrameKeyMessage) => act(async () => port.onmessage?.({ data })), taken: () => port.onmessage !== null };
    };

    return { element, offer };
}

function key(
    type: 'keydown' | 'keyup',
    name: string,
    code: string,
    modifiers: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey', boolean>> = {}
): FrameKeyMessage {
    return { type, key: name, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, altGraph: false, ...modifiers };
}

beforeEach(async () => {
    page = mount();
    await page.render(<Listener />);
});

afterEach(async () => {
    jest.useRealTimers();
    await page.unmount();
    useUi.setState({ paletteOpen: false });
    useUsagePeekShown.setState({ shown: false });
});

test('a shortcut pressed in a visual runs in the window once', async () => {
    const { offer } = openFrame(VISUAL_HOST_PATH);
    const { say, chords } = offer();

    await say(key('keydown', 'k', 'KeyK', MOD));
    expect(useUi.getState().paletteOpen).toBe(true);
    expect(chords[0]).toContainEqual({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...MOD, keys: ['KeyK'] });

    await say(key('keydown', 'k', 'KeyK', MOD));
    expect(useUi.getState().paletteOpen).toBe(false);
});

test('Option held in a visual shows the usage card until it goes up or the keyboard leaves the window', async () => {
    jest.useFakeTimers();

    const focused = spyOn(document, 'hasFocus');
    const { say } = openFrame(VISUAL_HOST_PATH).offer();

    const hold = async (): Promise<void> => {
        await say(key('keydown', 'Alt', 'AltLeft', { altKey: true }));
        await act(async () => void jest.advanceTimersByTime(PEEK_DELAY_MS));
        expect(useUsagePeekShown.getState().shown).toBe(true);
    };

    try {
        await hold();
        await say(key('keyup', 'Alt', 'AltLeft'));
        expect(useUsagePeekShown.getState().shown).toBe(false);

        await hold();
        focused.mockReturnValue(true);
        await say({ type: 'blur' });
        expect(useUsagePeekShown.getState().shown).toBe(true);

        focused.mockReturnValue(false);
        await say({ type: 'blur' });
        expect(useUsagePeekShown.getState().shown).toBe(false);
    } finally {
        focused.mockRestore();
    }
});

test('a second port of a frame and the port of any other frame are refused', () => {
    const visual = openFrame(VISUAL_HOST_PATH);

    expect(visual.offer().taken()).toBe(true);
    expect(visual.offer().taken()).toBe(false);
    expect(openFrame('/__extensions/pets/index.html').offer().taken()).toBe(false);
});
