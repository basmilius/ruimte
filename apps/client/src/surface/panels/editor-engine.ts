import type { EditorEngine } from '@adecore/editor';
import { isApplePlatform, prefetcher } from '@adecore/ui';
import { codeHighlighter, ensureGrammar } from '@/code-highlighter';
import { currentEditorKeymap } from '@/surface/shortcut-overrides';
import { shellShortcuts } from '@/surface/terminal-keymap';
import SearchWorker from './search.worker.ts?worker';

let loading: Promise<EditorEngine> | null = null;
let loaded: EditorEngine | null = null;

/*
 * The editor loads with the first file opened, or earlier when the page is idle. It colors with the highlighter the viewer's `codeToHtml`
 * sits on (`highlight.ts`), so a grammar loads once for both, and it hands back the shortcuts any text
 * field does, so the palette opens from a file the way it does from the composer.
 */
export function loadEditorEngine(): Promise<EditorEngine> {
    loading ??= createEngine().then(
        (engine) => {
            loaded = engine;
            return engine;
        },
        (error: unknown) => {
            loading = null;
            throw error;
        }
    );
    return loading;
}

async function createEngine(): Promise<EditorEngine> {
    const { createSmartEditorEngine, shikiScopeColors, shikiTokenizers } = await import('@adecore/editor');
    const tokenizers = shikiTokenizers(codeHighlighter);
    return createSmartEditorEngine({
        searchWorker: () => new SearchWorker(),
        // The grammar of a language an extension defined goes in first, since the editor asks Shiki for it by name.
        tokenizer: async (language, theme, text) => {
            await ensureGrammar(language);
            return tokenizers(language, theme, text);
        },
        scopeColors: shikiScopeColors(codeHighlighter),
        // Asked on every key press, so a key a person rebinds reaches an editor that is already open.
        handBack: () => shellShortcuts(isApplePlatform()),
        keymap: () => currentEditorKeymap(),
        // Read as an editor opens, since the engine outlives the platform it loaded under in tests that share a page.
        get apple() {
            return isApplePlatform();
        }
    });
}

/* The engine once it is in, so a file opened after the first draws the editor from its first frame and not the placeholder. */
export function loadedEditorEngine(): EditorEngine | null {
    return loaded;
}

// A canvas full of files then mounts editors at once, instead of plain placeholders the editors replace.
prefetcher.register(loadEditorEngine);
