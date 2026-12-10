import i18next from 'i18next';
import type { StoreApi } from 'zustand';
import type { DocumentState } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';

type DocumentStore = Pick<StoreApi<DocumentState>, 'getState' | 'subscribe'>;

const DELETED_VIEW_TOAST = 'deleted-view-';

function toastOf(viewId: string): string {
    return `${DELETED_VIEW_TOAST}${viewId}`;
}

/* The view a toast offers to bring back, for an undo key that weighs it against other toasts on screen. */
export function deletedViewOfToast(toastId: string): string | null {
    return toastId.startsWith(DELETED_VIEW_TOAST) ? toastId.slice(DELETED_VIEW_TOAST.length) : null;
}

const watched = new WeakSet<DocumentStore>();

/* A trashed view that goes another way (put back, purged on leaving, deleted by another writer) takes its toast along. */
function watchTrash(document: DocumentStore): void {
    if (watched.has(document)) {
        return;
    }
    watched.add(document);
    document.subscribe((state, before) => {
        if (state.trashed === before.trashed) {
            return;
        }
        for (const entry of before.trashed) {
            if (!state.trashed.some((kept) => kept.view.id === entry.view.id)) {
                useToasts.getState().dismiss(toastOf(entry.view.id));
            }
        }
    });
}

/*
 * Says that a view a person deleted is gone, with the way back. What runs on it keeps running until
 * the toast goes, by running out or by being dismissed, and only then does the file lose the view.
 */
export function offerViewUndo(document: DocumentStore, viewId: string, name: string): void {
    watchTrash(document);
    useToasts.getState().show({
        id: toastOf(viewId),
        kind: 'deleted',
        title: i18next.t('shell:toasts.deletedView', { name }),
        action: {
            label: i18next.t('common:action.undo'),
            shortcut: keyOf('undo'),
            run: () => {
                document.getState().restoreView(viewId);
            }
        },
        onClose: () => document.getState().purgeTrash(viewId)
    });
}

export function undoLatestDeletion(document: DocumentStore): boolean {
    const latest = document.getState().trashed.at(-1);
    return latest !== undefined && document.getState().restoreView(latest.view.id);
}
