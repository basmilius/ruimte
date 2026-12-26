import { createFocusRegistry } from '@/surface/panels/focus-registry';
import type { EditorLanguage } from './ruimte-editor-language';

const languages = createFocusRegistry<EditorLanguage>((language) => language.editor.focus());

/* An editor's language side and the element it draws in, so a command from the palette or the menu finds the editor that has the keyboard. */
export const registerFocusedLanguage = languages.register;
export const subscribeFocusedLanguages = languages.subscribe;
export const availableLanguageForCommand = languages.availableForCommand;
export const languageForCommand = languages.forCommand;
