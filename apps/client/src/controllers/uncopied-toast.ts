import type { UncopiedFile } from '@ruimte/contracts';
import i18next from 'i18next';
import { useToasts } from '@/state/toasts';

/* Names the ignored files that did not arrive in a worktree, for a start with no window left to say it in. */
export function toastUncopied(files: readonly UncopiedFile[] | undefined): void {
    if (files === undefined || files.length === 0) {
        return;
    }

    useToasts.getState().show({
        kind: 'error',
        title: i18next.t('shell:worktreeFiles.toast', { count: files.length }),
        description: files.map((file) => `${file.path}: ${file.message}`).join('\n')
    });
}
