import { defaultCanvases } from '@/state/canvas';
import { defaultDiagrams } from '@/state/diagram';
import { defaultDocumentStore } from '@/state/document';
import { defaultDrawings } from '@/state/drawing';
import { defaultProjectStore } from '@/state/project';
import type { WorkspaceStores } from '@/state/workspace-stores';

/*
 * The set every store module made on its own, which is the set of the window. A workspace fills it when
 * it opens and empties it when it goes, so a watcher that holds these never has to be told about another.
 */
export const defaultWorkspaceStores: WorkspaceStores = {
    canvases: defaultCanvases,
    document: defaultDocumentStore,
    drawings: defaultDrawings,
    diagrams: defaultDiagrams,
    project: defaultProjectStore
};
