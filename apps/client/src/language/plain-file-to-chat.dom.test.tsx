import { afterEach, expect, test } from 'bun:test';
import { realTimers } from '@adecore/editor-react';
import { FakeEditorEngine } from '@adecore/editor/fake';
import { useChatChooser } from '@/chat-offer/chat-chooser';
import { useProject } from '@/state/project';
import { until } from '../../testing/dom';
import { FakeLanguageTransport, readOnlyFiles } from './fake-daemon';
import { registerFocusedLanguage } from './focused-language';
import { languageCommandRows } from './language-commands';
import { createEditorLanguage } from './ruimte-editor-language';
import { RuimteProject } from './ruimte-project';

let cleanUp = (): void => undefined;

afterEach(() => {
    cleanUp();
    useChatChooser.getState().close();
    useProject.setState({ current: null });
});

test('the palette adds the selection of a file no language server serves to a chat', async () => {
    useProject.setState({ current: { folder: '/work/app' } as never });
    const element = document.createElement('div');
    element.tabIndex = -1;
    document.body.append(element);
    const project = new RuimteProject(new FakeLanguageTransport(), 'p1', '/work/app', readOnlyFiles());
    const editor = new FakeEditorEngine().mount(element, { text: 'error: port in use\n', theme: 'light' });
    const language = createEditorLanguage(project, editor, 'file:///work/app/server.log', 'plaintext', realTimers, { serve: false });
    const forget = registerFocusedLanguage(language, element);
    cleanUp = () => {
        forget();
        language.dispose();
        element.remove();
    };
    element.focus();

    languageCommandRows()
        .find((row) => row.id === 'selection-to-chat')!
        .run();
    await until(() => useChatChooser.getState().request !== null);

    expect(useChatChooser.getState().request?.offer.block).toBe('server.log:1\n```\nerror: port in use\n```');
});
