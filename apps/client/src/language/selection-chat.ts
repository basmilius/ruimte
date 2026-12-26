import type { EditorRange } from '@adecore/editor';
import { shikiLanguageOf, type EditorLanguage } from '@adecore/editor-react';
import type { Problem } from '@adecore/editor-react/models';
import { fileUriToPath } from '@adecore/lsp';
import { storedPathOf, type AgentKind } from '@ruimte/contracts';
import i18next from 'i18next';
import { lineRangeLabel, offerSelection, selectionBlock, startLinkedChatOrTell, type SelectionOffer } from '@/language/selection-to-chat';
import { basenameOf } from '@/paths/file-path';
import { useProject } from '@/state/project';
import { keyOf } from '@/surface/shortcut-overrides';
import { isShortcut } from './shortcut-keys';

const PLAIN_IDS = new Set(['plaintext', 'text']);

/*
 * Sends code from the editor to a chat's prompt: the selection (the caret's line when nothing is selected)
 * or a problem with its lines, as a block that names its file and lines. A file shown as a node knows
 * its node, so a new chat gets a line from it; a tab names its path and the file becomes a node then.
 */
export class SelectionChatFeature {
    private readonly language: EditorLanguage;
    private nodeId: string | null = null;

    constructor(language: EditorLanguage) {
        this.language = language;
        language.onDispose(
            language.onServedKey((event) => {
                if (!isShortcut(keyOf('selectionToChat'), event)) {
                    return false;
                }
                this.choose();
                return true;
            })
        );
    }

    /* The node this editor is drawn in; null for a tab or a view of its own. */
    bindNode(nodeId: string | null): void {
        this.nodeId = nodeId;
    }

    /* Opens the chooser under the selection, or goes straight to the one chat linked to the file. */
    choose(): void {
        const { editor } = this.language;
        const range = this.range();
        const rect = editor.rectAt(range.end);
        const at = rect === null ? { x: window.innerWidth / 2, y: window.innerHeight / 3 } : { x: rect.left, y: rect.bottom };
        offerSelection({ ...this.offerFor(range), shortcut: keyOf('selectionToChat'), returnFocus: () => editor.focus() }, at);
    }

    /* A new chat with this agent, linked to the file, with the selection in its prompt. */
    askAbout(provider: AgentKind): void {
        void startLinkedChatOrTell(this.offerFor(this.range()), provider);
    }

    /* A new chat with this agent about one problem: its lines and what the server said. */
    askAboutProblem(problem: Problem, provider: AgentKind): void {
        const { diagnostic } = problem;
        const offer = this.offerFor(this.wholeLines(diagnostic.range));
        const code = diagnostic.code === undefined ? '' : ` (${diagnostic.source === undefined ? '' : `${diagnostic.source} `}${diagnostic.code})`;
        const message = i18next.t('chat:selection.problem', { message: `${diagnostic.message}${code}` });
        void startLinkedChatOrTell({ ...offer, block: `${offer.block}\n\n${message}` }, provider);
    }

    /* The selection, or the whole line under the caret while nothing is selected. */
    private range(): EditorRange {
        const { editor } = this.language;
        const selection = editor.getSelection();
        if (selection.start.line !== selection.end.line || selection.start.character !== selection.end.character) {
            return selection;
        }
        return this.wholeLines(selection);
    }

    private wholeLines({ start, end }: EditorRange): EditorRange {
        // A range that ends at the start of a line did not take that line.
        const last = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
        return { start: { line: start.line, character: 0 }, end: { line: last, character: this.language.editor.getText().split('\n')[last]?.length ?? 0 } };
    }

    private offerFor(range: EditorRange): SelectionOffer {
        const { editor, uri, languageId } = this.language;
        const absolute = fileUriToPath(uri) ?? uri;
        const path = storedPathOf(useProject.getState().current?.folder ?? null, absolute);
        const text = editor.textInRange(range);
        // A selection that ends at the start of a line did not take that line.
        const endsOnBreak = range.end.character === 0 && range.end.line > range.start.line;
        const startLine = range.start.line + 1;
        const endLine = endsOnBreak ? range.end.line : range.end.line + 1;
        const language = PLAIN_IDS.has(languageId) ? null : shikiLanguageOf(languageId);
        return {
            block: selectionBlock(lineRangeLabel(path, startLine, endLine), text, language),
            label: lineRangeLabel(basenameOf(absolute), startLine, endLine),
            source: this.nodeId === null ? { path: absolute } : { nodeId: this.nodeId }
        };
    }
}
