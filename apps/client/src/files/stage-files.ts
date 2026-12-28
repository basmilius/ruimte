import { messageOf } from '@adecore/ui';
import { absoluteOf } from '@ruimte/contracts';
import i18next from 'i18next';
import { perform } from '@/action-port/perform';
import { useFiles } from '@/state/files';
import { useToasts } from '@/state/toasts';

/*
 * Move files in and out of the index, and their open diffs along. The git panel wraps its own busy flag and
 * status read around this; everywhere else the daemon's watcher is what brings the new status along.
 */
export async function stageFiles(cwd: string, paths: readonly string[], staged: boolean): Promise<void> {
    if (paths.length === 0) {
        return;
    }
    try {
        await perform(staged ? 'git.stage' : 'git.unstage', { repository: cwd, paths: [...paths] });
        useFiles.getState().setStaged(
            paths.map((path) => absoluteOf(cwd, path)),
            staged
        );
    } catch (error: unknown) {
        const message = messageOf(error, i18next.t('panels:error.generic'));
        useToasts.getState().show({
            title: staged ? i18next.t('panels:git.stage.failed') : i18next.t('panels:git.stage.unstageFailed'),
            description: message,
            kind: 'error',
            output: message
        });
    }
}
