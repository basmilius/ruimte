import { afterEach, expect, test } from 'bun:test';
import { FakeEditor } from '@adecore/editor/fake';
import { act } from 'react';
import { followEditorSelection, selectionInFront, useEditorSelectionSource, useFileSelection } from '@/extensions/editor-selection';
import { fileInfoOf } from '@/extensions/file-info';
import { mountDraftEditor } from '@/files/draft-editor';
import { FileActionsContext } from '@/files/file-actions';
import { FileToolbar } from '@/files/FileToolbar';
import { registerCell } from '@/layout/cell-rects';
import { useDocument } from '@/state/document';
import { LOCAL_ENDPOINT_ID } from '@/state/endpoints';
import { contribute } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { textDrafts } from '@/state/text-drafts';
import { TransportError } from '@/transport-api/transport';
import { clickOn, mount, type Mounted } from '../../testing/dom';
import { connectFakeMachine, FakeMachine } from '../../testing/fake-machine';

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

test('is told no more once the path of the file leads somewhere closed, and again once it leads back', async () => {
    const file = '/work/a/src/app.ts';
    const machine = new FakeMachine();
    const element = document.createElement('div');
    let kind: 'file' | 'closed' = 'file';
    // Every selection an extension was told, also one that stood for a moment only.
    const told: (string | undefined)[] = [];

    machine.answer('extension.fileCheck', () => {
        if (kind === 'closed') {
            throw new TransportError('outside-project', `${file} is outside the project folder`);
        }

        return { kind };
    });
    document.body.append(element);
    disposers.push(connectFakeMachine(machine), contribute('editorReaders', { id: 'acme.probe' }), () => element.remove());
    useProject.setState({ current: { projectId: 'p1', name: 'A', folder: '/work/a' } as never });
    disposers.push(textDrafts.hold(LOCAL_ENDPOINT_ID, file));

    const engine = { mount: (host: HTMLElement, options: object) => new FakeEditor(host, options as never) };
    const { editor, unmount } = mountDraftEditor(
        engine as never,
        element,
        textDrafts,
        { endpointId: LOCAL_ENDPOINT_ID, path: file, disk: { text: TEXT, mtime: 1 } },
        {
            theme: 'light',
            label: 'app.ts'
        } as never
    );
    const surface = { current: element };
    const Follow = () => {
        useEditorSelectionSource(editor, file, surface);

        const text = useFileSelection(file)?.text;

        told.push(text);

        return <p>{text ?? 'closed'}</p>;
    };
    const received = (text: string, mtime: number) => act(async () => textDrafts.received(LOCAL_ENDPOINT_ID, file, { text, mtime }));

    disposers.push(unmount);
    mounted = mount();
    await mounted.render(<Follow />);
    await act(async () => editor.setSelection(range(0, 0, 6)));

    expect(mounted.host.textContent).toBe('export');

    // What a person typed and saved came from no other place, so nothing is asked and the selection stays.
    const saved = TEXT.replace('const a', 'const b');

    told.length = 0;
    await act(async () => textDrafts.edit(LOCAL_ENDPOINT_ID, file, saved));
    await received(saved, 1.5);
    await act(async () => editor.setSelection(range(0, 0, 6)));

    expect(mounted.host.textContent).toBe('export');
    expect(machine.requests('extension.fileCheck')).toHaveLength(1);

    kind = 'closed';
    await received('secret of another folder\n', 2);
    await act(async () => editor.setSelection(range(0, 0, 6)));

    expect(mounted.host.textContent).toBe('closed');
    expect(told).not.toContain('secret');

    kind = 'file';
    await received(TEXT, 3);
    await act(async () => editor.setSelection(range(0, 0, 6)));

    expect(mounted.host.textContent).toBe('export');
    expect(machine.requests('extension.fileCheck')).toHaveLength(3);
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
