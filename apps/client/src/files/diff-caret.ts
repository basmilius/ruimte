import type { DiffSource } from '@adecore/editor-react';
import type { DiffSourceLine } from '@adecore/merge';
import { isApplePlatform } from '@adecore/ui';
import { useEffect, useEffectEvent, useRef, useState, type RefCallback } from 'react';
import { create } from 'zustand';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { useDocument } from '@/state/document';
import { useFiles } from '@/state/files';
import { createFocusRegistry } from '@/surface/panels/focus-registry';
import { matchesKeymapRow } from '@/surface/shortcut-overrides';

interface DiffCaretStore {
    /* Where the caret of each diff tab stands in its file, keyed by the tab, so the tab's menu can say the line. In memory only. */
    carets: Record<string, DiffSourceLine>;
    setCaret(key: string, at: DiffSourceLine | null): void;
}

export const useDiffCarets = create<DiffCaretStore>((set, get) => ({
    carets: {},
    setCaret(key, at) {
        const current = get().carets[key];
        if (current?.line === at?.line && current?.column === at?.column) {
            return;
        }
        const { [key]: _dropped, ...rest } = get().carets;
        set({ carets: at === null ? rest : { ...rest, [key]: at } });
    }
}));

/* A diff and the element it draws in, so the palette and the menu open the file of the diff that has the keyboard. */
const diffs = createFocusRegistry<() => boolean>();

function openAt(path: string, source: DiffSource): boolean {
    const at = source.at();
    if (at === null) {
        return false;
    }
    // The cell takes the keyboard for the tab; the jump hands it on to the editor, so the line can be edited at once.
    void perform('file.preview', { path, line: at.line, column: at.column })
        .then(({ path: opened }) => useFiles.getState().requestCaret(opened))
        .catch(ignoreRefusal);
    return true;
}

export function diffInFront(): boolean {
    const { activeViewId } = useDocument.getState();
    const tab = activeViewId === null ? undefined : useFiles.getState().tabs.find((entry) => entry.key === activeViewId);
    return tab !== undefined && 'view' in tab && tab.view !== undefined;
}

/* Opens the file at the caret of the diff with the keyboard, else of the diff the active view had it last. */
export function openFileAtDiffCaret(): boolean {
    return diffs.availableForCommand()?.() ?? false;
}

/*
 * What a diff of the file at `path` (absolute) hands `UnifiedDiff`: its panes open the file at the caret on
 * Jump to Source and keep the caret's place under `tabKey`. The key is the diff's own, bound on its editors
 * and not on `window`, since a file's editor gives the same key to Text End or Method Down.
 */
export function useDiffCaret(path: string, tabKey: string): { surface: RefCallback<HTMLElement>; onSource(source: DiffSource): () => void } {
    // State and not a ref: panes whose engine is already loaded mount before the element around them is attached.
    const [surface, setSurface] = useState<HTMLElement | null>(null);
    const sources = useRef(new Set<DiffSource>());
    // The pane that had the keyboard last, which is the one a split diff means.
    const last = useRef<DiffSource | null>(null);

    // Only the pane with the keyboard speaks: the caret of the other one also moves when a gap unfolds.
    const take = (source: DiffSource): void => {
        if (!source.editor.hasFocus?.()) {
            return;
        }

        last.current = source;
        useDiffCarets.getState().setCaret(tabKey, source.at());
    };

    // A pane takes over as it gets the keyboard, also before its caret first moves.
    const onFocusIn = useEffectEvent((): void => sources.current.forEach(take));
    const openAtLast = useEffectEvent((): boolean => last.current !== null && openAt(path, last.current));

    useEffect(() => {
        if (surface === null) {
            return;
        }

        const follow = (): void => onFocusIn();
        const offFocus = diffs.register(() => openAtLast(), surface);
        surface.addEventListener('focusin', follow);

        return () => {
            offFocus();
            surface.removeEventListener('focusin', follow);
        };
    }, [surface]);

    const onSource = (source: DiffSource): (() => void) => {
        const apple = isApplePlatform();
        const offCaret = source.editor.onCaret(() => take(source));

        const offKey = source.editor.onKeyDown((event) => {
            if (!matchesKeymapRow('jumpToSource', event, apple)) {
                return false;
            }

            return openAt(path, source);
        });

        sources.current.add(source);

        return () => {
            sources.current.delete(source);
            offCaret();
            offKey();

            if (last.current === source) {
                last.current = null;
                useDiffCarets.getState().setCaret(tabKey, null);
            }
        };
    };

    return { surface: setSurface, onSource };
}
