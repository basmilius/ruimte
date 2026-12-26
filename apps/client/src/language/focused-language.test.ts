import { describe, expect, test } from 'bun:test';
import { FakeBox, focusPage } from '../../testing/focus-page';
import { languageForCommand, registerFocusedLanguage } from './focused-language';
import type { EditorLanguage } from './ruimte-editor-language';

describe('the editor a menu command means', () => {
    const page = focusPage();

    test('gets the keyboard back through its language once the keyboard left it for something else in the view', () => {
        let focused = 0;
        const language = { editor: { focus: () => void (focused += 1) } } as unknown as EditorLanguage;
        const surface = new FakeBox();
        page.mount(new FakeBox(), surface, (element) => registerFocusedLanguage(language, element));
        surface.dispatchEvent(new Event('focusin'));
        page.active = {};

        expect(languageForCommand()).toBe(language);
        expect(focused).toBe(1);
    });
});
