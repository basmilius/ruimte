import { create } from 'zustand';
import { textDrafts, type DraftSaveReason } from '@/state/text-drafts';

export interface PendingClose {
    endpointId: string;
    /* The files that did not save, absolute on the daemon's machine. */
    paths: readonly string[];
    /* `dropped` is the text the person let go of, per file, when they did. */
    run(dropped?: ReadonlyMap<string, string>): void;
    /* The question was put away without closing: kept editing, or the dialog was dismissed. */
    dismissed?(): void;
}

export const useUnsavedClose = create<{ pending: PendingClose | null }>(() => ({ pending: null }));

/*
 * Closes a tab, a view or a node once what it shows is on disk. A file with unsaved changes is saved
 * first, and only one that will not save (it moved on disk, or the machine said no) is a question.
 */
export function closeAfterSaving(
    endpointId: string,
    paths: readonly string[],
    run: PendingClose['run'],
    dismissed?: () => void,
    reason: DraftSaveReason = 'manual'
): void {
    const unsaved = [...new Set(paths)].filter((path) => textDrafts.isUnsaved(endpointId, path));
    if (unsaved.length === 0) {
        run();
        return;
    }
    void Promise.all(unsaved.map((path) => textDrafts.save(endpointId, path, reason))).then((saved) => {
        const failed = unsaved.filter((_, index) => !saved[index]);
        if (failed.length === 0) {
            run();
            return;
        }
        // A question that is still up is taken over by this one, which settles it as dismissed.
        useUnsavedClose.getState().pending?.dismissed?.();
        useUnsavedClose.setState({ pending: { endpointId, paths: failed, run, dismissed } });
    });
}

/* The same as a question somebody waits for. An edit nobody typed is asked about and never saved on the way out. */
function textMayGo(endpointId: string, paths: readonly string[], dropped?: Map<string, string>): Promise<boolean> {
    return new Promise((resolve) => {
        closeAfterSaving(
            endpointId,
            paths,
            (texts) => {
                texts?.forEach((text, path) => dropped?.set(path, text));
                resolve(true);
            },
            () => resolve(false),
            'afterDelay'
        );
    });
}

/*
 * Whether this window may go as far as its text is concerned, or one project (`endpointKey`) may go to another window:
 * what storage has no room for is saved, or let go of by the person.
 */
export async function unkeptTextMayGo(project?: string): Promise<boolean> {
    for (const { endpointId, paths } of textDrafts.unkept(project)) {
        if (!(await textMayGo(endpointId, paths))) {
            return false;
        }
    }

    return true;
}

/*
 * On `beforeunload`, the last moment a window can still stay: at `pagehide` a storage without room takes the text along
 * unseen. The window goes by itself once the text is saved or the person let go of it.
 */
export function holdUnkeptText(event: Pick<Event, 'preventDefault'>, close: () => void = () => window.close()): void {
    if (textDrafts.unkept().length === 0) {
        return;
    }

    event.preventDefault();

    void unkeptTextMayGo().then((goes) => {
        if (goes) {
            close();
        }
    });
}

/*
 * Whether a project may go for good, which takes its kept text along. `dropped` holds the text the person let go of
 * already: a file that still or again has exactly that is not asked about twice, and any other text is.
 */
export function projectTextMayGo(endpointId: string, projectId: string, dropped: Map<string, string> = new Map()): Promise<boolean> {
    textDrafts.bringBack(endpointId, projectId);

    const paths = textDrafts.unsavedIn(endpointId, projectId).filter((path) => {
        if (textDrafts.draft(endpointId, path)?.text !== dropped.get(path)) {
            return true;
        }

        textDrafts.discard(endpointId, path);

        return false;
    });

    return textMayGo(endpointId, paths, dropped);
}

export function dismissClose(): void {
    const { pending } = useUnsavedClose.getState();
    useUnsavedClose.setState({ pending: null });
    pending?.dismissed?.();
}

/* The answer to that question: the drafts go, the files stay as they are on disk. */
export function closeWithoutSaving(pending: PendingClose): void {
    const dropped = new Map(pending.paths.map((path) => [path, textDrafts.draft(pending.endpointId, path)?.text ?? '']));
    for (const path of pending.paths) {
        textDrafts.discard(pending.endpointId, path);
    }
    pending.run(dropped);
}

export async function retryClose(pending: PendingClose): Promise<void> {
    const saved = await Promise.all(pending.paths.map((path) => textDrafts.save(pending.endpointId, path)));
    if (useUnsavedClose.getState().pending !== pending) {
        return;
    }
    const paths = pending.paths.filter((_, index) => !saved[index]);
    if (paths.length > 0) {
        useUnsavedClose.setState({ pending: { ...pending, paths } });
    } else {
        useUnsavedClose.setState({ pending: null });
        pending.run();
    }
}
