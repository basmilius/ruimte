import { absoluteOf, assertShape, openDiffProblem } from '@ruimte/contracts';
import type { ProjectCallHost } from '@/extensions/host/project/calls';
import { assertScope, callScope, currentProjectId } from '@/extensions/host/project/scope';
import { extensionRequest } from '@/extensions/machine-request';
import { conflictsDialog } from '@/registry/conflicts-dialog';
import { useFiles } from '@/state/files';
import { useSettings } from '@/state/settings';
import type * as PublicClient from '../../../../../../packages/extension/client';

/* What of git only a window has: a place to show a diff. */
export function gitAreas({ id, settle }: ProjectCallHost): Pick<typeof PublicClient.git, 'openDiff'> {
    return {
        openDiff(path, options) {
            assertShape(openDiffProblem(path, options));

            return settle('git.openDiff', async () => {
                const scope = callScope();
                const staged = options?.staged === true;
                // A person sees what opens, so the machine judges the file as for `git.diff`, without reading it.
                const found = await extensionRequest(scope.link, 'extension.diffCheck', {
                    id,
                    projectId: currentProjectId(),
                    path,
                    staged,
                    ...(options?.repository === undefined ? {} : { repository: options.repository })
                });

                assertScope(scope);

                // Three versions, which a diff with two sides cannot show.
                if (found.conflicted) {
                    conflictsDialog.set({ cwd: found.root, path: found.path });

                    return;
                }

                useFiles.getState().open(absoluteOf(found.root, found.path), useSettings.getState().filesTabLimit, {
                    kind: 'diff',
                    cwd: found.root,
                    scope: 'worktree',
                    staged
                });
            });
        }
    };
}
