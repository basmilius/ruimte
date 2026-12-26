import { defineBehaviors } from '@/commands/behavior';
import { diffInFront, openFileAtDiffCaret } from '@/files/diff-caret';
import { currentEndpointId } from '@/state/current-endpoint';
import { useFiles } from '@/state/files';
import { shownFolderOf, useProject } from '@/state/project';
import { fileManagerName, serverInfoOf } from '@/state/server';
import { useUi } from '@/state/ui';
import { revealFile } from '@/surface/reveal-file';
import { transportFor } from '@/transport';

export const FILE_BEHAVIORS = defineBehaviors({
    'file-new': {
        run: () => useFiles.getState().requestCreate('file'),
        offered: (moment) => moment.inWorkspace && moment.folder !== null,
        afterClose: true
    },
    'folder-new': {
        run: () => useFiles.getState().requestCreate('directory'),
        offered: (moment) => moment.inWorkspace && moment.folder !== null,
        afterClose: true
    },
    reveal: {
        run: () => {
            const path = shownFolderOf(useProject.getState().current);
            const transport = transportFor(currentEndpointId());

            if (path !== null && transport !== null) {
                revealFile(transport, path);
            }
        },
        offered: (moment) => moment.folder !== null && { values: { app: fileManagerName(serverInfoOf(moment.endpointId).platform) } }
    },
    'open-file-at-line': { run: openFileAtDiffCaret, offered: (moment) => moment.inWorkspace && diffInFront(), afterClose: true },
    'panel-files': { run: () => useUi.getState().togglePanel('files'), offered: (moment) => moment.inWorkspace && !moment.scratch }
});
