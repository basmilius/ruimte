import type * as Project from '../../extension/project';
import { isNodeAccent } from './node-accents.ts';
import type { ProjectCanvasView, ProjectView } from './project.ts';

/* What an extension is told of the views and the loose texts of a project, for the machine and the client alike. */

/*
 * An extension's own view is `extension`, as its nodes are. A separator has no name of its own: the machine stores a word for one,
 * a client none, and a person reads neither.
 */
export function extensionViewInfo(view: ProjectView): Project.ViewInfo {
    return {
        id: view.id,
        kind: view.kind,
        name: view.kind === 'separator' ? '' : (view.name ?? ''),
        icon: ('icon' in view ? view.icon?.value : undefined) ?? null
    };
}

export function extensionTextsOf({ id: viewId, texts }: Pick<ProjectCanvasView, 'id' | 'texts'>): Project.CanvasText[] {
    return texts.map(({ id, text, color, x, y }) => ({ id, text, color: isNodeAccent(color) ? color : null, x, y, view: { id: viewId } }));
}
