import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';
import type { DialogQuestion } from '../dialog-question';
import type { DesktopIpc } from './ipc';
import { installWindowClosing } from './window-closing';

/* A window whose page asks about `files` as it is told of the close, the way the client does. */
class FakeWindow {
    readonly id: number;
    files: string[] = [];
    opacity = 0;
    told = 0;
    closes = 0;
    private readonly page: (window: FakeWindow) => void;

    readonly webContents = {
        send: (channel: string) => {
            if (channel === 'window:closing') {
                this.told++;
                this.page(this);
            }
        }
    };

    constructor(id: number, page: (window: FakeWindow) => void) {
        this.id = id;
        this.page = page;
    }

    isMinimized(): boolean {
        return false;
    }

    setOpacity(opacity: number): void {
        this.opacity = opacity;
    }

    show(): void {}
    focus(): void {}

    close(): void {
        this.closes++;
    }
}

function rig(language = 'en') {
    const channels = new Map<string, (event: { window: FakeWindow }, value: unknown) => unknown>();
    const asked: { window: FakeWindow; opacity: number; question: Omit<DialogQuestion, 'detail'> }[] = [];
    let respond: (button: number) => void = () => undefined;

    const send = (window: FakeWindow, channel: string, value: unknown): unknown => channels.get(channel)!({ window }, value);

    const page = async (window: FakeWindow): Promise<void> => {
        if (window.files.length === 0) {
            send(window, 'window:close-answer', 'close');

            return;
        }

        send(window, 'window:close-answer', 'asking');
        const closes = await send(window, 'window:ask-lose-text', window.files);
        send(window, 'window:close-answer', closes ? 'close' : 'stay');
    };

    const windows = [1, 2].map((id) => new FakeWindow(id, (window) => void page(window)));
    const ipc = {
        on: (channel: string, handler: never) => void channels.set(channel, handler),
        handle: (channel: string, handler: never) => void channels.set(channel, handler),
        senderWindow: (event: { window: FakeWindow }) => event.window
    } as unknown as DesktopIpc;

    const closing = installWindowClosing(ipc, {
        language: () => language,
        window: (id) => windows.find((window) => window.id === id) as never,
        ask: (window, question) => {
            const shown = window as unknown as FakeWindow;
            asked.push({ window: shown, opacity: shown.opacity, question });

            return new Promise((resolve) => {
                respond = resolve;
            });
        }
    });

    windows.forEach((window) => send(window, 'window:close-answer', 'ready'));

    return { closing, first: windows[0]!, second: windows[1]!, asked, send, respond: (button: number) => respond(button) };
}

async function turns(): Promise<void> {
    for (let i = 0; i < 10; i++) {
        await Promise.resolve();
    }
}

const CANCEL = 0;
const CLOSE = 1;

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

test('a page closes its window through the shell, which fires the `close` a page skips', () => {
    const { first, second, send } = rig();
    send(first, 'window:close', undefined);

    expect([first.closes, second.closes]).toEqual([1, 0]);
});

describe('text that is kept nowhere', () => {
    test('is asked about in a dialog on its window, which is visible by then, and Cancel keeps the window', async () => {
        const { closing, first, asked, respond } = rig();
        let closed = 0;
        first.files = ['notes.md'];

        expect(closing.mayClose(1, () => closed++)).toBe(false);
        await turns();
        expect(asked).toEqual([
            {
                window: first,
                opacity: 1,
                question: {
                    type: 'question',
                    buttons: ['Cancel', 'Close without saving'],
                    defaultId: CANCEL,
                    cancelId: CANCEL,
                    message: 'Closing this window loses your unsaved text in notes.md.'
                }
            }
        ]);

        // A person takes longer than the shell waits for a page.
        jest.advanceTimersByTime(60_000);
        await turns();
        expect(closed).toBe(0);

        respond(CANCEL);
        await turns();
        expect(closed).toBe(0);

        closing.mayClose(1, () => closed++);
        await turns();
        respond(CLOSE);
        await turns();
        expect(closed).toBe(1);
    });

    test('counts the files, in the language of the interface', async () => {
        const { closing, first, asked } = rig('nl');
        first.files = ['notes.md', 'plan.md'];
        closing.mayClose(1, () => undefined);
        await turns();

        expect(asked[0]!.question).toMatchObject({
            buttons: ['Annuleren', 'Sluiten zonder opslaan'],
            message: 'Als je dit venster sluit, verlies je niet-opgeslagen tekst in 2 bestanden.'
        });
    });

    test.each([
        ['Cancel', CANCEL, false],
        ['Close without saving', CLOSE, true]
    ] as const)('in the second window settles a quit or an update before a window closes: %s', async (_label, button, goes) => {
        const { closing, first, second, asked, respond } = rig();
        second.files = ['notes.md'];
        const settled = closing.settle(() => [1, 2]);
        await turns();
        expect(asked.map(({ window }) => window)).toEqual([second]);

        respond(button);
        expect(await settled).toBe(goes);

        // Closing asks the page again only after a Cancel.
        expect([closing.mayClose(1, () => undefined), closing.mayClose(2, () => undefined)]).toEqual([goes, goes]);
        expect([first.told, second.told]).toEqual(goes ? [1, 1] : [2, 2]);
    });

    test('a quit while the question of a closing window is open waits for that answer and asks nothing twice', async () => {
        const { closing, first, asked, respond } = rig();
        first.files = ['notes.md'];
        closing.mayClose(1, () => undefined);
        await turns();
        const settled = closing.settle(() => [1, 2]);
        await turns();
        respond(CANCEL);

        expect(await settled).toBe(false);
        expect(asked).toHaveLength(1);
    });

    test('a page that names nothing readable gets no dialog', async () => {
        const { first, asked, send } = rig();

        for (const files of [null, [], [1], 'notes.md']) {
            expect(await send(first, 'window:ask-lose-text', files)).toBe(false);
        }

        expect(asked).toEqual([]);
    });
});
