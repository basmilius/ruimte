import { afterEach, expect, test } from 'bun:test';
import { DESIGN_METHODS } from './design-protocol';
import { DESIGN_RUNTIME } from './design-runtime';

interface Posted {
    method: string;
    params?: { element?: { selector: string }; [name: string]: unknown };
}

type Listener = (event: object) => void;

const CANVAS = '<meta name="ruimte-design" content="canvas">';

/*
 * Runs the runtime on a page of `head` and `body`. What it listens to stays here, since on the window it would be
 * every later test's; capture listeners stand apart, as a page can stop an event before the others hear it.
 */
function runRuntime(head = '', body = '') {
    const posted: Posted[] = [];
    const parent = { postMessage: (message: Posted) => posted.push(message) };
    const listeners: { type: string; listener: Listener; capture: boolean }[] = [];

    const fire = (type: string, event: object, capture = true): void => {
        for (const entry of listeners.filter((each) => each.type === type && each.capture === capture)) {
            entry.listener(event);
        }
    };

    document.head.innerHTML = head;
    document.body.innerHTML = body;
    new Function('window', 'addEventListener', 'removeEventListener', DESIGN_RUNTIME)(
        { parent },
        (type: string, listener: Listener, options?: unknown) => listeners.push({ type, listener, capture: options === true }),
        () => undefined
    );

    return {
        posted,
        fire,
        tell: (method: string, params: object): void => fire('message', { source: parent, data: { jsonrpc: '2.0', method, params } }, false)
    };
}

afterEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '';
});

test('a press anywhere in a page tells the stage before the page can stop it', () => {
    const { posted, fire } = runRuntime();

    fire('pointerdown', {});

    expect(posted.map((message) => message.method)).toContain(DESIGN_METHODS.press);
});

test('Escape in a page goes to the stage, except while Edit changes text in place, which it ends', () => {
    const { posted, fire, tell } = runRuntime();
    let blurred = 0;
    const key = (target: object): object => ({
        key: 'Escape',
        isComposing: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target,
        preventDefault: () => undefined
    });

    fire('keydown', key({ isContentEditable: false }));
    tell(DESIGN_METHODS.tool, { tool: 'edit' });
    fire('keydown', key({ isContentEditable: true, blur: () => blurred++ }));

    expect(posted.filter((message) => message.method === DESIGN_METHODS.escape)).toHaveLength(1);
    expect(blurred).toBe(1);
});

test('another tool ends a text being edited in place, so its last change still reaches the stage', () => {
    const { posted, fire, tell } = runRuntime('', '<h1>Pricing</h1>');
    const heading = document.querySelector('h1')!;

    // happy-dom focuses no contenteditable element without a tab index.
    heading.tabIndex = -1;
    tell(DESIGN_METHODS.tool, { tool: 'edit' });
    fire('dblclick', { target: heading, preventDefault: () => undefined });
    heading.textContent = 'Plans';
    tell(DESIGN_METHODS.tool, { tool: 'view' });

    expect(posted.filter((message) => message.method === DESIGN_METHODS.text).map((message) => message.params?.after)).toEqual(['Plans']);
});

test('a canvas page opens at its top left at 100%, and tells the stage only that it is ready', () => {
    const { posted } = runRuntime(CANVAS, '<div id="1a"></div>');

    expect(document.getElementById('ruimte-design-world')?.style.transform).toBe('translate(48px, 48px) scale(1)');
    expect(posted.map((message) => message.method)).toEqual([DESIGN_METHODS.ready]);
});

test('a board hands its wheel and a middle drag to the stage, and grabs while it pans', () => {
    const { posted, fire } = runRuntime(CANVAS, '<div id="1a"></div>');
    const grabbing = (): boolean => document.documentElement.classList.contains('ruimte-design-grabbing');
    let prevented = 0;
    const preventDefault = (): void => {
        prevented++;
    };

    fire('wheel', { deltaX: 3, deltaY: -40, deltaMode: 0, ctrlKey: true, metaKey: false, timeStamp: 7, clientX: 100, clientY: 60, preventDefault }, false);
    fire('pointerdown', { button: 1, pointerId: 4, clientX: 10, clientY: 10, target: document.getElementById('1a') });
    expect(grabbing()).toBe(true);
    fire('mousedown', { button: 1, preventDefault });
    fire('pointermove', { pointerId: 4, clientX: 25, clientY: 4 });
    fire('pointerup', { pointerId: 4 });

    expect(grabbing()).toBe(false);
    expect(posted.find((message) => message.method === DESIGN_METHODS.wheel)?.params).toEqual({
        deltaX: 3,
        deltaY: -40,
        deltaMode: 0,
        ctrlKey: true,
        metaKey: false,
        timeStamp: 7,
        x: 100,
        y: 60
    });
    expect(posted.find((message) => message.method === DESIGN_METHODS.pan)?.params).toEqual({ dx: 15, dy: -6 });
    expect(prevented).toBe(2);
});

test('a pick on a board names the element as the file has it, and an edit under that name still lands in the world of the board', () => {
    const body = '<h1>Pricing</h1><div id="1a"></div><div>Notes</div>';
    const edits = 'body > h1:nth-of-type(1) { color: red !important; }\nbody > #ruimte-design-world > div:nth-of-type(2) { color: blue !important; }';
    const { posted, fire, tell } = runRuntime(`${CANVAS}<style id="ruimte-edits">${edits}</style>`, body);
    const world = document.getElementById('ruimte-design-world')!;
    const notes = world.lastElementChild as HTMLElement;

    tell(DESIGN_METHODS.tool, { tool: 'edit' });
    fire('click', { target: notes, preventDefault: () => undefined, stopPropagation: () => undefined });

    const selector = posted.find((message) => message.method === DESIGN_METHODS.pick)?.params?.element?.selector;

    tell(DESIGN_METHODS.style, { selector, styles: { 'font-size': '20px' } });

    const file = new DOMParser().parseFromString(`<html><body>${body}</body></html>`, 'text/html');

    expect(selector).toBe('body > div:nth-of-type(2)');
    expect(file.querySelector(selector!)?.textContent).toBe('Notes');
    expect([world.style.fontSize, notes.style.fontSize]).toEqual(['', '20px']);
    expect(document.getElementById('ruimte-edits')!.textContent).toBe(
        'body > #ruimte-design-world > h1:nth-of-type(1) { color: red !important; }\nbody > #ruimte-design-world > div:nth-of-type(2) { color: blue !important; }'
    );
});
