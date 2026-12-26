import type { MenuFacts } from '@/commands/menu-context';
import { availableLanguageForCommand } from '@/language/focused-language';
import { availableEditorForCommand } from '@/surface/panels/focused-editor';

declare module '@/commands/menu-context' {
    interface MenuFacts {
        /* A code editor with language features has the keyboard, or had it last in the active view. It may have no language server. */
        languageAvailable: boolean;

        /* An editor of any kind has the keyboard, or had it last in the active view. */
        editorAvailable: boolean;
    }
}

export function languageFacts(): Pick<MenuFacts, 'languageAvailable' | 'editorAvailable'> {
    return { languageAvailable: availableLanguageForCommand() !== null, editorAvailable: availableEditorForCommand() !== null };
}
