import { useOverlayScrollbars } from '@adecore/ui';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ConflictFile } from '@/conflicts/conflict-model';
import { applyBlock, blockAt, conflictEditing, revealBlock, setSpans, spansField, spansOf, type ConflictDraft } from '@/conflicts/editor';

export interface EditorHandle {
    /* The file this editor holds, which is what an answer that arrives later is checked against. */
    readonly path: string;
    apply(block: number, lines: readonly string[]): void;
    reveal(block: number): void;
}

interface Props {
    readonly file: ConflictFile;
    /* What was typed the last time this file was open, or null to start from the merged draft. A
       getter, since the draft lives outside React between openings. */
    held(): ConflictDraft | null;
    onChange(draft: ConflictDraft, current: number | null): void;
    onReady(handle: EditorHandle | null): void;
}

/*
 * The merged file, and the only editable side of the three. It opens on what merges by itself, with
 * every conflict marked where it sits; taking a side replaces that stretch, and typing in one is
 * answering it just the same. What comes out is the file as it will be written, never a marker.
 */
export function ConflictEditor({ file, held, onChange, onReady }: Props) {
    const host = useRef<HTMLDivElement>(null);
    const latest = useRef({ onChange, onReady, held });
    const [scroller, setScroller] = useState<HTMLElement | null>(null);
    const scrollbars = useOverlayScrollbars(scroller, { axis: 'both' });

    useLayoutEffect(() => {
        latest.current = { onChange, onReady, held };
    });

    useEffect(() => {
        const element = host.current;
        if (element === null) {
            return;
        }
        const draft = latest.current.held();
        const view = new EditorView({
            state: EditorState.create({
                doc: draft?.text ?? file.text,
                extensions: [
                    lineNumbers(),
                    history(),
                    keymap.of([...defaultKeymap, ...historyKeymap]),
                    indentUnit.of('    '),
                    conflictEditing,
                    EditorView.updateListener.of((update) => {
                        const spans = update.state.field(spansField);
                        // Taking a side the file already reads as settles a conflict without changing a character.
                        if (update.docChanged || update.selectionSet || spans !== update.startState.field(spansField)) {
                            latest.current.onChange({ text: update.state.doc.toString(), spans }, blockAt(update.state, update.state.selection.main.head));
                        }
                    })
                ]
            }),
            parent: element
        });
        // The spans carry positions, so they go in once the document they point into is there.
        view.dispatch({ effects: setSpans.of(draft?.spans ?? spansOf(view.state.doc, file.spans)) });
        latest.current.onChange({ text: view.state.doc.toString(), spans: view.state.field(spansField) }, null);
        latest.current.onReady({
            path: file.path,
            apply: (block, lines) => applyBlock(view, block, lines),
            reveal: (block) => revealBlock(view, block)
        });
        // CodeMirror's scroller stays native; it gets the overlay bars here, over the host it fills.
        setScroller(view.scrollDOM);
        return () => {
            latest.current.onReady(null);
            setScroller(null);
            view.destroy();
        };
    }, [file]);

    // The host is its own stacking layer, so CodeMirror's gutter never rises over the bars beside it.
    return (
        <div className="relative flex min-h-0 grow flex-col">
            <div ref={host} className="conflict-editor isolate min-h-0 grow overflow-hidden" />
            {scrollbars}
        </div>
    );
}
