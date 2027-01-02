import type { WindowPicture } from '@/computer/use-computer-frame';
import { createDialogState } from '@/registry/dialog-state';
import { currentProjectKey } from '@/state/project';

interface LargePicture {
    /* The run of calls whose window it is. */
    run: string;
    /* The project it was opened in, the only one that draws it. */
    project: string | null;
    picture: WindowPicture;
}

/*
 * The window an agent works in, large. Its card keeps the picture up to date while it is drawn; once the turn folds the
 * card away the last picture stays, since the person was still looking at it.
 */
export const computerPictureDialog = createDialogState<LargePicture>();

const useStore = computerPictureDialog.store;

export function enlargePicture(run: string, picture: WindowPicture): void {
    computerPictureDialog.set({ run, project: currentProjectKey(), picture });
}

export function useEnlarged(run: string): boolean {
    return useStore((state) => state.request?.run === run);
}
