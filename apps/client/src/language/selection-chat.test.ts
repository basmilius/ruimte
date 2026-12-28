import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EMPTY_DRAFT, readDraft, writeDraft } from '@adecore/agents-react/chat';
import { realTimers } from '@adecore/editor-react';
import { keyOf as eventOf } from '@adecore/editor-react/testing';
import { FakeEditorEngine } from '@adecore/editor/fake';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useDocument } from '@/state/document';
import { useProject } from '@/state/project';
import { keyOf } from '@/surface/shortcut-overrides';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { scoreDocument } from '../../testing/score-document';
import { at, FakeLanguageTransport, readOnlyFiles } from './fake-daemon';
import { createEditorLanguage } from './ruimte-editor-language';
import { RuimteProject } from './ruimte-project';

// An editor is drawn only in a workspace, whose chunk installs this before it draws one (`App.tsx`).
installWorkspaceRegistries();

const uri = 'file:///work/app/src/score.ts';

async function setup(text = 'let one = 1;\nlet two = 2;\nlet three = 3;\n', serve = true) {
    const project = new RuimteProject(new FakeLanguageTransport(), 'p1', '/work/app', readOnlyFiles());
    const editor = new FakeEditorEngine().mount({} as HTMLElement, { text, theme: 'light' });
    const language = createEditorLanguage(project, editor, uri, 'typescript', realTimers, { serve });
    await language.document.ready;
    return { editor, language };
}

beforeEach(() => {
    useProject.setState({ current: { folder: '/work/app' } as never });
});

afterEach(() => {
    useDocument.getState().load(null, null);
    useChatChooser.getState().close();
    useProject.setState({ current: null });
    writeDraft('talk', EMPTY_DRAFT);
});

describe('adding the selection to a chat from the editor', () => {
    test('puts the selected lines, named by their path from the project folder, in the one chat the file node is linked to', async () => {
        useDocument.getState().load(scoreDocument(['talk'], [['score', 'talk']]), { activeViewId: 'main', views: {} });
        const { editor, language } = await setup();
        language.app.selectionChat.bindNode('score');
        editor.setSelection({ start: at(0, 0), end: at(1, 13) });
        expect(editor.press(eventOf(keyOf('selectionToChat')!))).toBe(true);
        expect(readDraft('talk').text).toBe('src/score.ts:1-2\n```typescript\nlet one = 1;\nlet two = 2;\n```\n\n');
        expect(useChatChooser.getState().request).toBeNull();
    });

    test('takes the line under the caret when nothing is selected, and asks when no chat is linked', async () => {
        useDocument.getState().load(scoreDocument(['talk'], []), { activeViewId: 'main', views: {} });
        const { editor, language } = await setup();
        language.app.selectionChat.bindNode('score');
        editor.moveCaret(at(1, 4));
        language.app.selectionChat.choose();
        const { request } = useChatChooser.getState();
        expect(request?.offer.block).toBe('src/score.ts:2\n```typescript\nlet two = 2;\n```');
        expect(request?.offer.label).toBe('score.ts:2');
        expect(request?.offer.source).toEqual({ nodeId: 'score' });
        expect(readDraft('talk').text).toBe('');
    });

    test('the key works in a file no language server serves', async () => {
        useDocument.getState().load(scoreDocument(['talk'], []), { activeViewId: 'main', views: {} });
        const { editor, language } = await setup('error: port in use\n', false);
        expect(language.served).toBe(false);

        expect(editor.press(eventOf(keyOf('selectionToChat')!))).toBe(true);
        expect(useChatChooser.getState().request?.offer.block).toContain('error: port in use');
    });

    test('a selection that ends at the start of a line leaves that line out, and a file in a tab offers its path', async () => {
        useDocument.getState().load(scoreDocument(['talk'], [['score', 'talk']]), { activeViewId: 'main', views: {} });
        const { editor, language } = await setup();
        editor.setSelection({ start: at(0, 0), end: at(2, 0) });
        language.app.selectionChat.choose();
        const { request } = useChatChooser.getState();
        expect(request?.offer.label).toBe('score.ts:1-2');
        expect(request?.offer.block).toBe('src/score.ts:1-2\n```typescript\nlet one = 1;\nlet two = 2;\n```');
        expect(request?.offer.source).toEqual({ path: '/work/app/src/score.ts' });
    });
});
