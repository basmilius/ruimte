import { describe, expect, test } from 'bun:test';
import type { Editor } from '@adecore/editor';
import { useDocument } from '@/state/document';
import { FakeBox, focusPage } from '../../../testing/focus-page';
import { activeViewEditorFor, editorForCommand, registerFocusedEditor } from './focused-editor';

function fakeEditor(): { editor: Editor; focused: () => number } {
    let focused = 0;
    const editor = { focus: () => void (focused += 1) } as unknown as Editor;
    return { editor, focused: () => focused };
}

describe('the editor an editing command means', () => {
    const page = focusPage();

    function mount(cell: FakeBox, surface: FakeBox, editor: Editor): void {
        page.mount(cell, surface, (element) => registerFocusedEditor(editor, element));
    }

    test('is the editor with the keyboard, which is not focused again', () => {
        const { editor, focused } = fakeEditor();
        const surface = new FakeBox();
        const input = {};
        surface.children.add(input);
        mount(new FakeBox(), surface, editor);
        page.active = input;
        expect(editorForCommand()).toBe(editor);
        expect(focused()).toBe(0);
    });

    test('is the editor the active view had last once the keyboard left it, and gets the keyboard back', () => {
        const { editor, focused } = fakeEditor();
        const cell = new FakeBox();
        const surface = new FakeBox();
        const other = {};
        cell.children.add(other);
        mount(cell, surface, editor);
        surface.dispatchEvent(new Event('focusin'));
        page.active = other;
        expect(editorForCommand()).toBe(editor);
        expect(focused()).toBe(1);
    });

    test('is nothing for an editor that never had the keyboard or sits in another view', () => {
        const { editor, focused } = fakeEditor();
        const surface = new FakeBox();
        mount(new FakeBox(), surface, editor);
        page.active = {};
        expect(editorForCommand()).toBeNull();
        surface.dispatchEvent(new Event('focusin'));
        useDocument.setState({ activeViewId: 'elsewhere' });
        expect(editorForCommand()).toBeNull();
        expect(focused()).toBe(0);
    });

    test('is the active view editor for a surface inside that view only', () => {
        const { editor } = fakeEditor();
        const cell = new FakeBox();
        const surface = new FakeBox();
        const inside = {};
        cell.children.add(inside);
        mount(cell, surface, editor);
        surface.dispatchEvent(new Event('focusin'));
        expect(activeViewEditorFor(inside as unknown as Element)).toBe(editor);
        expect(activeViewEditorFor({} as unknown as Element)).toBeNull();
    });
});
