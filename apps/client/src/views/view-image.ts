import { messageOf } from '@adecore/ui';
import { sameViewImage, viewIconOf, viewImageOf, type ProjectIconChoice, type ViewImage } from '@ruimte/contracts';
import i18next from 'i18next';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { useDocument } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { keyOf } from '@/surface/shortcut-overrides';
import { projectClient } from '@/workspace/connections';

function toastOf(viewId: string): string {
    return `view-image-${viewId}`;
}

function markOf(viewId: string): { name: string; icon: ProjectIconChoice | null; image: ViewImage | null } | null {
    const view = useDocument.getState().views.find((candidate) => candidate.id === viewId);
    return view ? { name: view.name ?? '', icon: viewIconOf(view), image: viewImageOf(view) } : null;
}

/*
 * The way back to the image a view wore, for as long as the toast stands. It goes through only while the view still
 * wears what this change left, so an undo never overwrites what another client chose since; a refusal says why and
 * leaves the view as it is.
 */
function offerImageUndo(viewId: string, title: string, previous: ViewImage | null, after: { image: ViewImage | null; icon: ProjectIconChoice | null }): void {
    useToasts.getState().show({
        id: toastOf(viewId),
        kind: 'success',
        title,
        action: {
            label: i18next.t('common:action.undo'),
            shortcut: keyOf('undo'),
            run: () => {
                void projectClient.setViewImage(viewId, { restore: previous, expect: after }).catch((e: unknown) => {
                    useToasts.getState().show({
                        id: toastOf(viewId),
                        kind: 'error',
                        title: i18next.t('shell:viewImage.undoRefused'),
                        description: messageOf(e, i18next.t('project:error.projectNotSaved'))
                    });
                });
            }
        }
    });
}

/* Gives a view the image a person picked, or with null takes it away so the symbol it kept shows again. */
export async function setViewImageAction(viewId: string, image: { mime: string; base64: string } | null): Promise<void> {
    const before = markOf(viewId);
    if (before === null) {
        return;
    }
    const result = await perform('view.setImage', { viewId, image });
    if (sameViewImage(before.image, result.image)) {
        return;
    }
    const title = i18next.t(result.image === null ? 'shell:viewImage.removed' : 'shell:viewImage.changed', { name: before.name });
    offerImageUndo(viewId, title, before.image, { image: result.image, icon: before.icon });
}

/*
 * A symbol picked or cleared is the last thing a person did, so it takes an image away as well. The dialog shows that
 * at once, and the toast it leaves puts the image back over the symbol.
 */
export async function pickViewSymbol(viewId: string, icon: ProjectIconChoice | null): Promise<void> {
    const before = markOf(viewId);
    const marked = await perform('view.setIcon', { viewId, icon: icon?.value ?? null }).catch(ignoreRefusal);
    if (marked !== null && before?.image && markOf(viewId)?.image === null) {
        offerImageUndo(viewId, i18next.t('shell:viewImage.removed', { name: before.name }), before.image, { image: null, icon });
    }
}
