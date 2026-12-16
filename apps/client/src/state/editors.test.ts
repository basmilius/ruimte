import { describe, expect, test } from 'bun:test';
import { createStore, type StoreApi } from 'zustand';
import { createEditorRegistry } from './editors';

interface Counter {
    value: number;
    bump(): void;
}

function counter(): StoreApi<Counter> {
    return createStore<Counter>((set) => ({ value: 0, bump: () => set((state) => ({ value: state.value + 1 })) }));
}

function registry(): ReturnType<typeof createEditorRegistry<Counter>> {
    return createEditorRegistry(counter);
}

describe('an editor per view', () => {
    test('the same view is the same editor, a different view is a different one', () => {
        const editors = registry();
        expect(editors.of('a')).toBe(editors.of('a'));
        expect(editors.of('a')).not.toBe(editors.of('b'));
    });

    test('a view nobody opened has no editor, and the blank one stands in for it', () => {
        const editors = registry();
        expect(editors.peek('a')).toBeNull();
        editors.of('a');
        expect(editors.peek('a')).not.toBeNull();
        expect(editors.of('a')).not.toBe(editors.blank);
    });

    test('keeping a list releases everything outside it', () => {
        const editors = registry();
        editors.of('a');
        editors.of('b');
        expect(editors.live().map(([viewId]) => viewId)).toEqual(['a', 'b']);
        editors.keep(['b']);
        expect(editors.live().map(([viewId]) => viewId)).toEqual(['b']);
        expect(editors.peek('a')).toBeNull();
    });

    test('a released view opens again as an empty editor, not as the one it had', () => {
        const editors = registry();
        editors.of('a').getState().bump();
        editors.release('a');
        expect(editors.of('a').getState().value).toBe(0);
    });
});

describe('what a reader subscribes to', () => {
    test('a change in any editor arrives named by the view it happened in', () => {
        const editors = registry();
        const seen: Array<[string, number]> = [];
        const off = editors.subscribe((viewId, state) => seen.push([viewId, state.value]));
        editors.of('a').getState().bump();
        editors.of('b').getState().bump();
        off();
        editors.of('a').getState().bump();

        expect(seen).toEqual([
            ['a', 1],
            ['b', 1]
        ]);
    });

    test('an editor that was released stops reaching the reader', () => {
        const editors = registry();
        const seen: string[] = [];
        editors.subscribe((viewId) => seen.push(viewId));
        const store = editors.of('a');
        editors.release('a');
        store.getState().bump();

        expect(seen).toEqual([]);
    });

    test('the shape is every open, every release and every move of the focus, never what is inside an editor', () => {
        const editors = registry();
        let changes = 0;
        const off = editors.subscribeShape(() => {
            changes += 1;
        });
        editors.of('a');
        editors.focus('a');
        // The same focus twice is not a change; a reader would rerender for nothing.
        editors.focus('a');
        editors.of('a').getState().bump();
        editors.release('a');
        off();
        editors.focus('b');

        expect(changes).toBe(3);
    });
});

describe('the focus', () => {
    test('nothing has it until the document says so, and a view can hold it before its editor exists, which is what a chat view is', () => {
        const editors = registry();
        expect(editors.focused()).toBeNull();
        editors.focus('chat-1');
        expect(editors.focused()).toBe('chat-1');
        expect(editors.peek('chat-1')).toBeNull();
    });
});
