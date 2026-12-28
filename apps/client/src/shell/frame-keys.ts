import { isApplePlatform, matchesShortcut, type Shortcut } from '@adecore/ui';
import { VISUAL_HOST_PATH } from '@ruimte/csp';
import { FRAME_KEYS_METHOD, type FrameChord, type FrameKeyMessage } from '@ruimte/csp/frame-keys';
import { boundLists } from '@/commands/registry';
import { extensionShortcut } from '@/extensions/action-shortcuts';
import { useContributions } from '@/state/extension-registry';
import { VIEW_SHORTCUTS } from '@/surface/canvas/shortcuts';

const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter) => `Key${letter}`);
const DIGITS = [...'0123456789'].flatMap((digit) => [`Digit${digit}`, `Numpad${digit}`]);
const MARKS = ['Comma', 'Period', 'Slash', 'Semicolon', 'Quote', 'Backquote', 'Backslash', 'BracketLeft', 'BracketRight', 'Space'];
const CODES = [...LETTERS, ...DIGITS, ...MARKS];

function chordOf(shortcut: Shortcut, apple: boolean): FrameChord {
    const modifiers = {
        metaKey: shortcut.meta || (shortcut.mod && apple),
        ctrlKey: shortcut.ctrl || (shortcut.mod && !apple),
        altKey: shortcut.alt,
        shiftKey: shortcut.shift
    };
    // `Dead` types nothing, so the shortcut answers by the place of the key alone.
    const codes = CODES.filter((code) => matchesShortcut(shortcut, { ...modifiers, key: 'Dead', code }, apple));

    return { ...modifiers, keys: codes.length > 0 ? codes : [shortcut.key] };
}

function windowChords(): FrameChord[] {
    const { window: windowKeys, workspace } = boundLists();
    const extensionKeys = useContributions.getState().slotEntries.flatMap(({ shortcut }) => (shortcut === undefined ? [] : [extensionShortcut(shortcut, '')]));
    const apple = isApplePlatform();

    return [...windowKeys, ...workspace]
        .map(([, shortcut]) => shortcut)
        .concat(VIEW_SHORTCUTS, extensionKeys)
        .map((shortcut) => chordOf(shortcut, apple));
}

function visualFrameOf(source: MessageEventSource): HTMLIFrameElement | null {
    const frame = [...document.querySelectorAll('iframe')].find((each) => each.contentWindow === source);

    return frame !== undefined && URL.parse(frame.src, location.href)?.pathname === VISUAL_HOST_PATH ? frame : null;
}

function answerFrameKey(frame: HTMLIFrameElement, message: FrameKeyMessage): void {
    if (message.type === 'blur') {
        // The window saw its own blur when the frame took the focus, so it hears of no later one, and a held key would stay held.
        if (!document.hasFocus() || document.activeElement instanceof HTMLIFrameElement) {
            window.dispatchEvent(new Event('blur'));
        }

        return;
    }

    const { type, altGraph, ...init } = message;

    frame.dispatchEvent(new KeyboardEvent(type, { ...init, modifierAltGraph: altGraph, bubbles: true, cancelable: true, composed: true }));
}

/*
 * Only the first port of a frame's window counts: the host page sends it before the agent's page exists,
 * so a port that comes later, also from a page the frame navigated to, is the agent's own. Kept outside
 * the listener, so a window that listens again still knows which frames sent theirs.
 */
const ports = new WeakMap<MessageEventSource, MessagePort>();

/* The keys a person presses in a design or a visual, pressed again on its frame so every listener of the window hears them. */
export function listenToFrameKeys(): () => void {
    const onMessage = (event: MessageEvent): void => {
        const { source } = event;
        const port = event.ports[0];

        if (port === undefined || source === null || event.data?.method !== FRAME_KEYS_METHOD) {
            return;
        }

        const frame = visualFrameOf(source);

        if (frame === null || ports.has(source)) {
            return;
        }

        ports.set(source, port);
        port.onmessage = ({ data }: MessageEvent<FrameKeyMessage>) => answerFrameKey(frame, data);
        port.postMessage(windowChords());
    };

    // The window blurs as a frame takes the focus, which is when a key set since the frame opened starts to matter.
    const onBlur = (): void => {
        const focused = document.activeElement;

        if (focused instanceof HTMLIFrameElement && focused.contentWindow !== null) {
            ports.get(focused.contentWindow)?.postMessage(windowChords());
        }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('blur', onBlur);

    return () => {
        window.removeEventListener('message', onMessage);
        window.removeEventListener('blur', onBlur);
    };
}
