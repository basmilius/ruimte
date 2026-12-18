import { beforeEach, describe, expect, test } from 'bun:test';
import { ManualTimers, keyOf as eventOf, settle } from '@adecore/editor-react/testing';
import { FakeEditorEngine } from '@adecore/editor/fake';
import { FakeEditorAssistModel } from '@/editor-assist/fake-model';
import { useSettings } from '@/state/settings';
import { useToasts } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';
import { installWorkspaceRegistries } from '@/wiring/workspace-registries';
import { FakeLanguageTransport } from './fake-daemon';
import { createEditorLanguage } from './ruimte-editor-language';
import { RuimteProject } from './ruimte-project';

// An editor is drawn only in a workspace, whose chunk installs this before it draws one (`App.tsx`).
installWorkspaceRegistries();

const uri = 'file:///work/app/src/a.ts';

function at(line: number, character: number) {
    return { line, character };
}

const TEXT = 'export function bestMatch(pool: Candidate[]): Candidate | null {\n    \n}\n';

async function setup(options: { available?: boolean; text?: string; caret?: { line: number; character: number } } = {}) {
    const transport = new FakeLanguageTransport();
    const model = new FakeEditorAssistModel(
        transport,
        options.available === false ? { available: false, reason: 'The selected editor model is unavailable.' } : {}
    );
    const project = new RuimteProject(transport, 'p1', '/work/app');
    const editor = new FakeEditorEngine().mount({} as HTMLElement, { text: options.text ?? TEXT, theme: 'light' });
    const timers = new ManualTimers();
    // The hints that are mounted now; a unit test has no DOM for React to render into.
    const hints: string[] = [];

    const ghostHint = (_container: HTMLElement, phase: 'progress' | 'ready') => {
        hints.push(phase);

        return () => {
            hints.splice(hints.indexOf(phase), 1);
        };
    };

    const language = createEditorLanguage(project, editor, uri, 'typescript', timers, { ghostHint });
    await language.document.ready;
    editor.moveCaret(options.caret ?? at(1, 4));
    const suggest = (): boolean => editor.press(eventOf(keyOf('suggestInline')!));
    return { transport, model, editor, language, project, timers, suggest, hints };
}

async function suggested({ model, language }: Pick<Awaited<ReturnType<typeof setup>>, 'model' | 'language'>, answer: string) {
    void language.app.ghost.request();
    await settle();
    model.answer(answer);
    await settle();
}

function key(name: string, extra: Record<string, boolean> = {}) {
    return { key: name, ...extra };
}

beforeEach(() => {
    useToasts.setState({ toasts: [] });
    useSettings.setState({ aiCodeHelp: true, aiGhostText: 'request' });
});

describe('ghost text on request', () => {
    test('Option+\\ asks for a continuation with the text on both sides of the caret and shows a hint while it waits', async () => {
        const { model, editor, language, suggest } = await setup();
        expect(suggest()).toBe(true);
        await settle();
        expect(model.last.purpose).toBe('ghost');
        expect(model.last.prompt).toContain('<before>\nexport function bestMatch(pool: Candidate[]): Candidate | null {\n    </before>');
        expect(model.last.prompt).toContain('<after>\n}\n</after>');
        expect(language.app.ghost.busy).toBe(true);
        expect(editor.lineActionsByOwner.get('ghost-progress')).toHaveLength(1);
        expect(editor.ghost).toBeNull();
    });

    test('draws what comes back after the caret without the lines it wrote again, and takes the hint away', async () => {
        const { model, editor, language } = await setup();
        await suggested(
            { model, language },
            'export function bestMatch(pool: Candidate[]): Candidate | null {\n    const [first] = rank(pool);\n    return first ?? null;\n}'
        );
        expect(editor.ghost).toMatchObject({ position: at(1, 4), text: 'const [first] = rank(pool);\n    return first ?? null;' });
        expect(editor.lineActionsByOwner.has('ghost-progress')).toBe(false);
        expect(language.app.ghost.busy).toBe(false);
        expect(language.app.ghost.active).toBe(true);
    });

    test('Escape while the model works cancels the request, and a late answer shows nothing', async () => {
        const { model, editor, language, transport } = await setup();
        // Records the cancel but lets the answer still arrive afterwards, to prove it shows nothing.
        transport.answers.set('editor.cancel', ({ id }: { id: string }) => {
            model.cancels.push(id);
            return {};
        });
        void language.app.ghost.request();
        await settle();
        expect(editor.press(key('Escape'))).toBe(true);
        await settle();
        expect(model.cancels).toEqual([model.last.id]);
        expect(language.app.ghost.busy).toBe(false);
        expect(editor.lineActionsByOwner.has('ghost-progress')).toBe(false);
        model.answer('return null;');
        await settle();
        expect(editor.ghost).toBeNull();
    });

    test('drops an answer for text that changed or a caret that moved in the meantime', async () => {
        const first = await setup();
        void first.language.app.ghost.request();
        await settle();
        first.editor.type(`${first.editor.getText()}// edit`);
        first.model.answer('return null;');
        await settle();
        expect(first.editor.ghost).toBeNull();

        const second = await setup();
        void second.language.app.ghost.request();
        await settle();
        second.editor.moveCaret(at(2, 0));
        second.model.answer('return null;');
        await settle();
        expect(second.editor.ghost).toBeNull();
    });

    test('with text after the caret on the line only the rest of that line is suggested', async () => {
        const { model, editor, language } = await setup({ text: 'const total = (1 + 2)\nnext();', caret: at(0, 13) });
        await suggested({ model, language }, '(1 + 2) * 3;\nconsole.log(total);');
        expect(editor.ghost?.text).toBe('(1 + 2) * 3;');
    });

    test('says so when there is nothing to suggest', async () => {
        const { model, editor, language } = await setup();
        await suggested({ model, language }, '}');
        expect(editor.ghost).toBeNull();
        expect(useToasts.getState().toasts.at(-1)?.title).toBe('No suggestion here');
    });

    test('says why the model is not there and asks for nothing', async () => {
        const { model, language } = await setup({ available: false });
        await language.app.ghost.request();
        expect(model.requests).toEqual([]);
        expect(useToasts.getState().toasts.at(-1)?.title).toBe('The selected editor model is unavailable.');
    });

    test('never asks with the setting off, and leaves the key to the editor', async () => {
        useSettings.setState({ aiGhostText: 'off' });
        const { model, language, suggest } = await setup();
        expect(suggest()).toBe(false);
        await language.app.ghost.request();
        expect(model.requests).toEqual([]);
        expect(useToasts.getState().toasts.at(-1)?.title).toContain('Suggestions are off');
    });

    test('sends no code before the person opted in to Explain, even with suggestions on request', async () => {
        useSettings.setState({ aiCodeHelp: false });
        const { model, language, suggest } = await setup();
        expect(suggest()).toBe(false);
        await language.app.ghost.request();
        expect(model.requests).toEqual([]);
    });

    test('never asks while typing, and does nothing over a selection', async () => {
        const { model, editor, language } = await setup();
        editor.type(`${editor.getText()}x`);
        await settle();
        expect(model.requests).toEqual([]);
        editor.setSelection({ start: at(0, 0), end: at(0, 6) });
        await language.app.ghost.request();
        expect(model.requests).toEqual([]);
    });
});
