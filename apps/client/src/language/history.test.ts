import { describe, expect, test } from 'bun:test';
import { FakeEditorEngine } from '@adecore/editor/fake';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { FakeLanguageTransport } from './fake-daemon';
import { createEditorLanguage } from './ruimte-editor-language';
import { RuimteProject } from './ruimte-project';

// An editor is drawn only in a workspace, whose chunk installs this before it draws one (`App.tsx`).
installWorkspaceRegistries();

const uri = 'file:///work/app/src/a.ts';
const other = 'file:///work/app/src/b.ts';

function at(line: number, character: number) {
    return { line, character };
}

async function setup() {
    const transport = new FakeLanguageTransport();
    const opened: Array<{ path: string; line: number }> = [];
    const project = new RuimteProject(transport, 'p1', '/work/app', null, (_folder, path, line) => opened.push({ path, line }));
    const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: 'one\ntwo\nthree\nlet value = 1;', theme: 'light' });
    const language = createEditorLanguage(project, editor, uri, 'typescript');
    await language.document.ready;
    return { editor, project, opened };
}

describe('jumps between files', () => {
    test('the Problems panel opens the place on its one-based line and records the caret it left', async () => {
        const { editor, project, opened } = await setup();
        editor.moveCaret(at(2, 1));
        project.language.jumpTo({ uri: other, position: at(8, 2) });
        expect(opened).toEqual([{ path: '/work/app/src/b.ts', line: 9 }]);
        expect(project.language.history.recent({ uri: other, position: at(8, 2) })).toEqual([{ uri, position: at(2, 1) }]);
    });
});
