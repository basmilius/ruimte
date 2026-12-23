import { afterEach, expect, test } from 'bun:test';
import { FakeEditor } from '@adecore/editor/fake';
import { act } from 'react';
import { followEditorSelection, selectionInFront } from '@/extensions/editor-selection';
import { fileInfoOf } from '@/extensions/file-info';
import { FileActionsContext } from '@/files/file-actions';
import { FileToolbar } from '@/files/FileToolbar';
import { registerCell } from '@/layout/cell-rects';
import { useDocument } from '@/state/document';
import { contribute } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { clickOn, mount, type Mounted } from '../../testing/dom';

const TEXT = 'export {};\nconst a = 1;\n';
const disposers: (() => void)[] = [];
let mounted: Mounted | null = null;

afterEach(async () => {
    await mounted?.unmount();
    mounted = null;
    disposers.splice(0).forEach((dispose) => dispose());
    useDocument.setState({ activeViewId: null });
    useProject.setState({ current: null });
});

/* An editor of a file, in the cell of a view of the grid or in a panel beside it. */
function editorOf(path: string, viewId: string | null): { editor: FakeEditor; element: HTMLElement } {
    const place = document.createElement('div');
    const element = document.createElement('div');

    element.tabIndex = -1;
    place.append(element);
    document.body.append(place);
    disposers.push(() => place.remove());

    if (viewId !== null) {
        registerCell(viewId, place);
        disposers.push(() => registerCell(viewId, null));
    }

    const editor = new FakeEditor(element, { text: TEXT } as never);

    disposers.push(followEditorSelection(editor, path, element));

    return { editor, element };
}

const range = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } });

test('stays while the keyboard goes to a panel, and goes once another view is in front', () => {
    const { editor, element } = editorOf('src/app.ts', 'view-1');
    const panel = document.createElement('button');

    document.body.append(panel);
    disposers.push(() => panel.remove());
    useDocument.setState({ activeViewId: 'view-1' });

    expect(selectionInFront()).toBeNull();

    element.focus();
    editor.setSelection(range(1, 6, 7));
    panel.focus();

    const selection = selectionInFront();

    expect(selection).toEqual({ path: 'src/app.ts', line: 2, column: 7, endLine: 2, endColumn: 8, text: 'a' });
    expect(selectionInFront()).toBe(selection);

    useDocument.setState({ activeViewId: 'view-2' });

    expect(selectionInFront()).toBeNull();
});

test('is that of an editor in a panel, whichever view is in front', () => {
    const { editor, element } = editorOf('notes.md', null);

    useDocument.setState({ activeViewId: 'view-1' });
    element.focus();
    editor.setSelection(range(0, 0, 6));

    expect(selectionInFront()?.text).toBe('export');
});

test('is told to a button of the toolbar of that file, also when it closes around a caret that stays', async () => {
    const { editor, element } = editorOf('src/app.ts', 'view-1');
    const ran: unknown[] = [];

    disposers.push(
        contribute('slotEntries', {
            id: 'a/explain',
            kind: 'action',
            title: 'Explain',
            slots: { editorToolbar: (context) => ({ title: `Explain ${(context as { selection: { text: string } | null }).selection?.text || 'nothing'}` }) },
            run: (context) => void ran.push(context)
        })
    );
    useProject.setState({ current: { projectId: 'p1', name: 'A', folder: '/work/a' } as never });
    mounted = mount();
    await mounted.render(
        <FileActionsContext.Provider value={{ path: '/work/a/src/app.ts', on: 'view' } as never}>
            <FileToolbar />
        </FileActionsContext.Provider>
    );

    const button = () =>
        [...(mounted?.host.querySelectorAll('button') ?? [])].find((each) => (each.getAttribute('aria-label') ?? each.textContent)?.startsWith('Explain'));

    await act(async () => editor.setSelection(range(0, 0, 6)));
    await clickOn(button() ?? null);

    expect(ran.at(-1)).toMatchObject({ file: fileInfoOf('/work/a/src/app.ts', '/work/a'), selection: { text: 'export', line: 1, column: 1, endColumn: 7 } });

    // The caret was at the end of the selection already, so the editor says nothing when it closes there.
    await act(async () => {
        editor.setSelection(range(0, 6, 6));
        element.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }));
    });
    await clickOn(button() ?? null);

    expect(ran.at(-1)).toMatchObject({ selection: { text: '', column: 7, endColumn: 7 } });
});
