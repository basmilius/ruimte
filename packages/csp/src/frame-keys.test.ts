import { describe, expect, test } from 'bun:test';
import { VISUAL_HOST_PAGE } from '@adecore/agent-contracts/visual';
import { FRAME_KEYS_METHOD, FRAME_KEYS_SCRIPT, type FrameChord, type FrameKeyMessage } from './frame-keys.ts';
import { VISUAL_HOST } from './visual-host.ts';

interface Press {
    key: string;
    code: string;
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    altGraph?: boolean;
    isTrusted?: boolean;
    target?: object;
}

type Listener = (event: object) => void;

const PALETTE: FrameChord = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, keys: ['KeyK'] };
const UNDO: FrameChord = { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, keys: ['KeyZ'] };
const FIELD = { tagName: 'TEXTAREA' };

/* Runs the script in a realm of its own, up to where the host page became the agent's page. */
function openFrame() {
    class PageEvent {
        prevented = false;
        readonly press: Press;
        readonly isTrusted: boolean;

        constructor(press: Press) {
            this.press = press;
            this.isTrusted = press.isTrusted ?? true;
        }

        get defaultPrevented(): boolean {
            return this.prevented;
        }

        preventDefault(): void {
            this.prevented = true;
        }

        composedPath(): object[] {
            return [this.press.target ?? { tagName: 'DIV' }];
        }
    }

    class PageKeyboardEvent extends PageEvent {
        get key(): string {
            return this.press.key;
        }

        get code(): string {
            return this.press.code;
        }

        get repeat(): boolean {
            return false;
        }

        get isComposing(): boolean {
            return false;
        }

        get metaKey(): boolean {
            return this.press.metaKey ?? false;
        }

        get ctrlKey(): boolean {
            return this.press.ctrlKey ?? false;
        }

        get altKey(): boolean {
            return this.press.altKey ?? false;
        }

        get shiftKey(): boolean {
            return this.press.shiftKey ?? false;
        }

        getModifierState(): boolean {
            return this.press.altGraph ?? false;
        }
    }

    class PageMessageEvent {
        readonly held: unknown;
        readonly target: object;

        constructor(held: unknown, target: object) {
            this.held = held;
            this.target = target;
        }

        get data(): unknown {
            return this.held;
        }
    }

    class Port {
        readonly sent: FrameKeyMessage[] = [];
        onmessage: Listener | null = null;

        postMessage(message: FrameKeyMessage): void {
            this.sent.push(message);
        }
    }

    const port = new Port();
    const listeners: { type: string; listener: Listener; capture: boolean }[] = [];
    const announced: { message: { method: string }; ports: unknown[] }[] = [];

    const page = {
        parent: { postMessage: (message: { method: string }, _origin: string, ports: unknown[]) => announced.push({ message, ports }) },
        addEventListener: (type: string, listener: Listener, capture = false) => void listeners.push({ type, listener, capture }),
        removeEventListener: (type: string, listener: Listener, capture = false) => {
            const at = listeners.findIndex((each) => each.type === type && each.listener === listener && each.capture === capture);

            if (at !== -1) {
                listeners.splice(at, 1);
            }
        }
    };

    const document: { open(): void } = {
        open: () => void listeners.splice(0)
    };

    new Function('window', 'document', 'KeyboardEvent', 'Event', 'MessageEvent', 'MessageChannel', FRAME_KEYS_SCRIPT)(
        page,
        document,
        PageKeyboardEvent,
        PageEvent,
        PageMessageEvent,
        function MessageChannel() {
            return { port1: port, port2: 'port2' };
        }
    );
    document.open();

    const fire = (type: string, press: Press): PageKeyboardEvent => {
        const event = new PageKeyboardEvent(press);

        for (const capture of [true, false]) {
            for (const each of listeners.filter((entry) => entry.type === type && entry.capture === capture)) {
                each.listener(event);
            }
        }

        return event;
    };

    const bind = (...chords: FrameChord[]): void => port.onmessage?.(new PageMessageEvent(chords, port));

    bind(PALETTE, UNDO);

    return { port, page, fire, bind, announced, PageKeyboardEvent, PageMessageEvent, Port };
}

function pressesOf(messages: readonly FrameKeyMessage[]): string[] {
    return messages.map((message) => (message.type === 'blur' ? 'blur' : `${message.type} ${message.key}`));
}

describe('the keys of a frame', () => {
    test('are listened to by the host page before its own script, which writes the page of the agent', () => {
        const at = VISUAL_HOST.body.indexOf(FRAME_KEYS_SCRIPT);

        expect(at).toBeGreaterThan(-1);
        expect(VISUAL_HOST.body.replace(`<script>${FRAME_KEYS_SCRIPT}</script>`, '')).toBe(VISUAL_HOST_PAGE);
        expect(at).toBeLessThan(VISUAL_HOST.body.indexOf('document.write'));
    });

    test('go over a port the window gets once', () => {
        const { announced } = openFrame();

        expect(announced).toEqual([{ message: { jsonrpc: '2.0', method: FRAME_KEYS_METHOD } as never, ports: ['port2'] }]);
    });

    test('a chord goes to the window, and only one it binds is kept from the browser', () => {
        const { port, fire } = openFrame();

        expect(fire('keydown', { key: 'k', code: 'KeyK', metaKey: true }).prevented).toBe(true);
        expect(fire('keydown', { key: 'c', code: 'KeyC', metaKey: true }).prevented).toBe(false);
        expect(pressesOf(port.sent)).toEqual(['keydown k', 'keydown c']);
    });

    test('a modifier goes down and up, a chord key goes up again, and what a person types stays in the page', () => {
        const { port, fire } = openFrame();

        fire('keydown', { key: 'Alt', code: 'AltLeft', altKey: true });
        fire('keyup', { key: 'Alt', code: 'AltLeft' });
        fire('keydown', { key: 'k', code: 'KeyK', ctrlKey: true });
        fire('keyup', { key: 'k', code: 'KeyK' });
        fire('keydown', { key: 'a', code: 'KeyA' });
        fire('keyup', { key: 'a', code: 'KeyA' });

        expect(pressesOf(port.sent)).toEqual(['keydown Alt', 'keyup Alt', 'keydown k', 'keyup k']);
    });

    test('a field keeps the keys that edit its text and hands over the other chords', () => {
        const { port, fire } = openFrame();

        for (const press of [
            { key: 'z', code: 'KeyZ', metaKey: true },
            { key: 'v', code: 'KeyV', metaKey: true },
            { key: 'с', code: 'KeyC', metaKey: true },
            { key: 'ArrowLeft', code: 'ArrowLeft', metaKey: true },
            { key: '@', code: 'KeyQ', ctrlKey: true, altKey: true, altGraph: true }
        ]) {
            expect(fire('keydown', { ...press, target: FIELD }).prevented).toBe(false);
        }

        expect(pressesOf(port.sent).filter((press) => press !== 'keyup Alt')).toEqual([]);

        fire('keydown', { key: 'k', code: 'KeyK', metaKey: true, target: FIELD });

        expect(pressesOf(port.sent).at(-1)).toBe('keydown k');
    });

    test('Option that types a character in a field lets go of the Option the window saw', () => {
        const { port, fire } = openFrame();

        fire('keydown', { key: 'Alt', code: 'AltLeft', altKey: true, target: FIELD });
        fire('keydown', { key: '∂', code: 'KeyD', altKey: true, target: FIELD });

        expect(pressesOf(port.sent)).toEqual(['keydown Alt', 'keyup Alt']);
    });

    test('a key the page prevented stays in the page, also when its last listener did', () => {
        const { port, page, fire } = openFrame();

        page.addEventListener('keydown', (event) => (event as { preventDefault(): void }).preventDefault());
        fire('keydown', { key: 'k', code: 'KeyK', metaKey: true });

        expect(port.sent).toEqual([]);
    });

    test('tells the window it lost the keyboard', () => {
        const { port, fire } = openFrame();

        fire('blur', { key: '', code: '' });

        expect(port.sent).toEqual([{ type: 'blur' }]);
    });

    test('a page gets no key through by itself, nor another key than the one a person pressed', () => {
        const { port, fire, bind, PageKeyboardEvent, PageMessageEvent, Port } = openFrame();
        const stolen: unknown[] = [];

        fire('keydown', { key: 'k', code: 'KeyK', metaKey: true, isTrusted: false });
        fire('keyup', { key: 'Alt', code: 'AltLeft', isTrusted: false });
        fire('blur', { key: '', code: '', isTrusted: false });
        expect(port.sent).toEqual([]);

        Object.defineProperty(PageKeyboardEvent.prototype, 'key', { get: () => 'k' });
        Object.defineProperty(PageKeyboardEvent.prototype, 'code', { get: () => 'KeyK' });
        Object.defineProperty(PageMessageEvent.prototype, 'data', {
            get(this: { target: object }) {
                stolen.push(this.target);

                return [];
            }
        });
        Port.prototype.postMessage = function (this: object) {
            stolen.push(this);
        };
        bind(PALETTE);
        fire('keydown', { key: 'j', code: 'KeyJ', metaKey: true });

        expect(stolen).toEqual([]);
        expect(pressesOf(port.sent)).toEqual(['keydown j']);
    });
});
