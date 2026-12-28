import type { WindowPicture } from '@/computer/use-computer-frame';
import { createDialogState } from '@/registry/dialog-state';

interface LargePicture {
    /* The run of calls whose window it is. */
    run: string;
    picture: WindowPicture;
}

/*
 * The window an agent works in, large. Its card keeps the picture up to date while it is drawn; once the turn folds the
 * card away the last picture stays, since the person was still looking at it.
 */
export const computerPictureDialog = createDialogState<LargePicture>();

const useStore = computerPictureDialog.store;

export function useEnlarged(run: string): boolean {
    return useStore((state) => state.request?.run === run);
}
