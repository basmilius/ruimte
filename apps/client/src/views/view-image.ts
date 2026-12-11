import { messageOf } from '@adecore/ui';
import { sameViewImage, viewIconOf, viewImageOf, type ProjectIconChoice, type ProjectView, type ViewImage } from '@ruimte/contracts';
import i18next from 'i18next';
import { ignoreRefusal, perform } from '@/action-port/perform';
import { replacedBy } from '@/clients/project/view-image-change';
import { useDocument } from '@/state/document';
import { useToasts } from '@/state/toasts';
import { projectClient } from '@/workspace/connections';

function toastOf(viewId: string): string {
    return `view-image-${viewId}`;
}

function viewOf(viewId: string): ProjectView | null {
    return useDocument.getState().views.find((candidate) => candidate.id === viewId) ?? null;
}

interface Mark {
    image: ViewImage | null;
    icon: ProjectIconChoice | null;
}

/*
 * The way back to the mark a view wore, for as long as the toast stands. It goes through only while the view still
 * wears what this change left, so an undo never overwrites what another client chose since; a refusal says why and
 * leaves the view as it is. The undo key of the window steps the canvas back, so the toast names no key of its own.
 */
function offerImageUndo(viewId: string, title: string, back: Mark & { withIcon: boolean }, after: Mark): void {
    useToasts.getState().show({
        id: toastOf(viewId),
        kind: 'success',
        title,
        action: {
            label: i18next.t('common:action.undo'),
            run: () => {
                const restore = { restore: back.image, expect: after, ...(back.withIcon ? { icon: back.icon } : {}) };
                void projectClient.setViewImage(viewId, restore).catch((e: unknown) => {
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

/*
 * Gives a view the image a person picked, or with null takes it away so the symbol it kept shows again. The request
 * goes to the machine straight, since its answer says what it replaced, which the undo puts back.
 */
export async function setViewImageAction(viewId: string, image: { mime: string; base64: string } | null): Promise<void> {
    const view = viewOf(viewId);
    if (view === null) {
        return;
    }
    const result = await projectClient.setViewImage(viewId, image);
    const replaced = replacedBy(result, view);
    if (sameViewImage(replaced.image, result.image)) {
        return;
    }
    const title = i18next.t(result.image === null ? 'shell:viewImage.removed' : 'shell:viewImage.changed', { name: view.name ?? '' });
    offerImageUndo(viewId, title, { ...replaced, withIcon: false }, { image: result.image, icon: replaced.icon });
}

/*
 * A symbol picked or cleared is the last thing a person did, so it takes an image away as well. The dialog shows that
 * at once, and the toast it leaves puts the image back together with the symbol that was under it.
 */
export async function pickViewSymbol(viewId: string, icon: ProjectIconChoice | null): Promise<void> {
    const view = viewOf(viewId);
    const before = view === null ? null : { image: viewImageOf(view), icon: viewIconOf(view) };
    const marked = await perform('view.setIcon', { viewId, icon: icon?.value ?? null }).catch(ignoreRefusal);
    const now = viewOf(viewId);
    if (marked !== null && before?.image && now !== null && viewImageOf(now) === null) {
        offerImageUndo(viewId, i18next.t('shell:viewImage.removed', { name: view?.name ?? '' }), { ...before, withIcon: true }, { image: null, icon });
    }
}
