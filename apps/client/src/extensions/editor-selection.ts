import type { Editor, EditorRange } from '@adecore/editor';
import { extensionProjectPath, relativeTo } from '@ruimte/contracts';
import { useEffect, useSyncExternalStore, type RefObject } from 'react';
import { extensionRequest } from '@/extensions/machine-request';
import { cellElement, isInCell } from '@/layout/cell-rects';
import { currentEndpointId, useEndpointId } from '@/state/current-endpoint';
import { useDocument } from '@/state/document';
import { useContributions } from '@/state/extension-registry';
import { useProject } from '@/state/project';
import { textDrafts, useTextDrafts } from '@/state/text-drafts';
import { machineTransport } from '@/transport';
import { orNull } from '@/transport-api/transport';
import type * as PublicClient from '../../../../packages/extension/client';

type EditorSelection = PublicClient.EditorSelection;

/* An editor whose file an extension may read about, by its path in the project. */
interface OpenEditor {
    readonly path: string;
    readonly element: HTMLElement;
    /* Null while the machine has yet to say whether what the editor holds now is an extension's to read. */
    selection(): EditorSelection | null;
}

const editors = new Set<OpenEditor>();
const listeners = new Set<() => void>();
// The last of them a person was in.
let recent: OpenEditor | null = null;

function changed(): void {
    for (const listener of [...listeners]) {
        listener();
    }
}

function subscribe(listener: () => void): () => void {
    const stopDocument = useDocument.subscribe((state, before) => {
        if (state.activeViewId !== before.activeViewId) {
            listener();
        }
    });

    listeners.add(listener);

    return () => {
        stopDocument();
        listeners.delete(listener);
    };
}

function sameRange(one: EditorRange, other: EditorRange): boolean {
    return (
        one.start.line === other.start.line &&
        one.start.character === other.start.character &&
        one.end.line === other.end.line &&
        one.end.character === other.end.character
    );
}

/* Places in the editor count from 0, everywhere in the extension API from 1. */
function selectionIn(path: string, { start, end }: EditorRange, text: string): EditorSelection {
    return { path, line: start.line + 1, column: start.character + 1, endLine: end.line + 1, endColumn: end.character + 1, text };
}

/* The editor tells when its caret moves, which it does not while a selection opens or closes around a caret that stays. */
const SELECTING = ['keyup', 'pointerup', 'focusout'] as const;

function listen(element: HTMLElement, name: (typeof SELECTING)[number], listener: () => void): () => void {
    element.addEventListener(name, listener);

    return () => element.removeEventListener(name, listener);
}

/*
 * Follows an editor until the function it answers is called. Its selection stays one object while neither its range nor its
 * text changes, and is null while `isOpen` answers false.
 */
export function followEditorSelection(editor: Editor, path: string, element: HTMLElement, isOpen: () => boolean = () => true): () => void {
    // A change of the text keeps the range at times, so the range alone does not say whether the text is still right.
    let stale = false;
    let range = editor.getSelection();
    let selection = selectionIn(path, range, editor.textInRange(range));
    const entry: OpenEditor = {
        path,
        element,
        selection() {
            if (!isOpen()) {
                return null;
            }

            const now = editor.getSelection();
            const kept = sameRange(now, range);

            if (!kept || stale) {
                const text = editor.textInRange(now);

                stale = false;

                if (!kept || text !== selection.text) {
                    range = now;
                    selection = selectionIn(path, now, text);
                }
            }

            return selection;
        }
    };
    const edited = (): void => {
        stale = true;
        changed();
    };
    const entered = (): void => {
        recent = entry;
        changed();
    };
    const stops = [editor.onCaret(changed), editor.onChange(edited), ...SELECTING.map((name) => listen(element, name, changed))];

    editors.add(entry);
    element.addEventListener('focusin', entered);

    if (element.contains(document.activeElement)) {
        entered();
    }

    return () => {
        stops.forEach((stop) => stop());
        editors.delete(entry);
        element.removeEventListener('focusin', entered);

        if (recent === entry) {
            recent = null;
        }

        changed();
    };
}

/*
 * The selection of the editor a person was in last, also once the keyboard went to a panel that asks about it. Null once
 * another view is in front: what stood selected there is no longer what the person looks at.
 */
export function selectionInFront(): EditorSelection | null {
    if (recent === null) {
        return null;
    }

    const { activeViewId } = useDocument.getState();
    const cell = activeViewId === null ? null : cellElement(activeViewId);

    return cell?.contains(recent.element) === true || !isInCell(recent.element) ? recent.selection() : null;
}

export function useSelectionInFront(): EditorSelection | null {
    return useSyncExternalStore(subscribe, selectionInFront);
}

/* What is selected in the editor of one file, for the slots around it. Of two editors on that file, the one a person was in. */
export function useFileSelection(file: string): EditorSelection | null {
    const folder = useProject((state) => state.current?.folder);

    return useSyncExternalStore(subscribe, () => {
        const path = folder === undefined ? null : relativeTo(folder, file);
        const open = recent?.path === path ? recent : [...editors].find((each) => each.path === path);

        return open?.selection() ?? null;
    });
}

/* Whether the machine lets an extension read this file: in the project folder past every symlink, outside `.git` and `.ruimte`. */
async function isReadable(endpointId: string, projectId: string, path: string, readers: readonly { id: string }[]): Promise<boolean> {
    // The rule is the same for each, but a machine answers only for an extension it has.
    for (const { id } of readers) {
        const answer = await orNull('extension.fileCheck', extensionRequest(machineTransport(endpointId), 'extension.fileCheck', { id, projectId, path }));

        if (answer !== null) {
            return answer.kind === 'file';
        }
    }

    return false;
}

/*
 * Lets extensions with `editor.read` read the selection of this editor, once the machine said its file is theirs to read. It is
 * asked again for every text that comes from the disk, since a folder or a link may lead elsewhere by then.
 */
export function useEditorSelectionSource(editor: Editor | null, file: string, surface: RefObject<HTMLElement | null>): void {
    const readers = useContributions((state) => state.editorReaders);
    const endpointId = useEndpointId();
    const projectId = useProject((state) => state.current?.projectId);
    const folder = useProject((state) => state.current?.folder);

    useEffect(() => {
        const element = surface.current;

        // A file of another machine than the project's is none of the project.
        if (
            editor === null ||
            element === null ||
            readers.length === 0 ||
            projectId === undefined ||
            folder === undefined ||
            endpointId !== currentEndpointId()
        ) {
            return;
        }

        if (extensionProjectPath(folder, file) === null) {
            return;
        }

        const draft = () => textDrafts.draft(endpointId, file);
        let last = draft();
        // The text from the disk the machine answered for. Compared where the selection is read, since the editor tells of a
        // reload before this hears of it.
        let judged: { disk: string | undefined } | null = null;
        let stop: (() => void) | null = null;
        let asked = 0;
        let live = true;
        const judge = async (): Promise<void> => {
            const turn = ++asked;
            const readable = await isReadable(endpointId, projectId, file, readers);

            if (!live || turn !== asked) {
                return;
            }

            if (!readable) {
                stop?.();
                stop = null;

                return;
            }

            judged = { disk: draft()?.disk };
            stop ??= followEditorSelection(editor, relativeTo(folder, file), element, () => judged !== null && judged.disk === draft()?.disk);
            changed();
        };
        const stopDrafts = useTextDrafts.subscribe(() => {
            const before = last;

            last = draft();

            if (last === undefined || last.disk === before?.disk) {
                return;
            }

            // A save: the disk got what the editor held already.
            if (last.disk === before?.text) {
                if (judged !== null && judged.disk === before.disk) {
                    judged = { disk: last.disk };
                }

                return;
            }

            void judge();
        });

        void judge();

        return () => {
            live = false;
            stopDrafts();
            stop?.();
        };
    }, [editor, endpointId, file, folder, projectId, readers, surface]);
}
