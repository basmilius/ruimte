import { createCanvasStore } from '@/state/canvas';
import { createDiagramStore } from '@/state/diagram';
import { createDocumentStore } from '@/state/document';
import { createDrawingStore } from '@/state/drawing';
import { createEditorRegistry } from '@/state/editors';
import { createProjectStore } from '@/state/project';
import type { WorkspaceStores } from '@/state/workspace-stores';

/*
 * A set of project stores of its own, for a test that wants to be left alone by the window's set. Made
 * together, because the document hands every view its editor and reads back what those editors hold.
 */
export function createWorkspaceStores(): WorkspaceStores {
    const canvases = createEditorRegistry(createCanvasStore);
    const drawings = createEditorRegistry(createDrawingStore);
    // Laid out at once, since a unit test has no frames.
    const diagrams = createEditorRegistry(() => createDiagramStore((callback) => callback()));

    return { canvases, drawings, diagrams, document: createDocumentStore({ canvases, drawings, diagrams }), project: createProjectStore() };
}
