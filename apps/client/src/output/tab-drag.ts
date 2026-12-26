import { carriesArtifact, dropArtifactTab, droppedArtifact } from '@/output/artifact-drag';
import type { TabDragKind } from '@/surface/tab-drags';

export const ARTIFACT_TAB_DRAG: TabDragKind = {
    id: 'artifact',
    carries: carriesArtifact,
    drop(transfer, at, zone, index) {
        const artifact = droppedArtifact(transfer);
        if (artifact === null) {
            return false;
        }
        dropArtifactTab(artifact, at, zone, index);
        return true;
    }
};
