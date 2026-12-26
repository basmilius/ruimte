import type { Editor } from '@adecore/editor';
import { cellElement } from '@/layout/cell-rects';
import { useDocument } from '@/state/document';
import { createFocusRegistry } from './focus-registry';

const editors = createFocusRegistry<Editor>((editor) => editor.focus());

/* An editor and the element it draws in, so a command from the palette or the menu finds the editor that has the keyboard. */
export const registerFocusedEditor = editors.register;
export const focusedEditor = editors.focused;
export const subscribeFocusedEditors = editors.subscribe;
export const availableEditorForCommand = editors.availableForCommand;
export const editorForCommand = editors.forCommand;

/* The active view's last focused editor, when `surface` belongs to that view. */
export function activeViewEditorFor(surface: Element): Editor | null {
    const state = useDocument.getState();
    const cell = state.activeViewId === null ? null : cellElement(state.activeViewId);

    return cell !== null && cell.contains(surface) ? editors.recentIn(cell) : null;
}
