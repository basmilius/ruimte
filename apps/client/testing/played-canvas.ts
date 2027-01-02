import { arrangeRects, groupFrame, isCanvasView, type ExtensionErrorCode, type ProjectCanvasView, type ProjectNode } from '@ruimte/contracts';
import { useDocument } from '@/state/document';
import type * as Project from '../../../packages/extension/project';

type Refuse = (code: ExtensionErrorCode, message: string) => Error;

/*
 * What a machine that is played writes on a canvas no cell shows, which reaches the window as a change of the project does. The
 * rules of the machine have tests of their own.
 */
export function playedCanvas(refuse: Refuse) {
    const holding = (has: (view: ProjectCanvasView) => boolean): ProjectCanvasView => {
        const view = useDocument
            .getState()
            .views.filter(isCanvasView)
            .find((each): boolean => has(each));

        if (view === undefined) {
            throw refuse('not-found', 'The machine does not have it');
        }

        return view;
    };
    const put = (next: ProjectCanvasView): void => {
        useDocument.setState(({ views }) => ({ views: views.map((view) => (view.id === next.id ? next : view)) }));
    };
    const together = (refs: readonly Project.NodeRef[]): { view: ProjectCanvasView; nodes: ProjectNode[] } => {
        const view = holding((each) => each.nodes.some((node) => refs.some(({ id }) => id === node.id)));

        return { view, nodes: refs.flatMap(({ id }) => view.nodes.find((node) => node.id === id) ?? []) };
    };

    return {
        'canvas.updateText': ({ id }: Project.TextRef, { color, ...patch }: Project.TextPatch): null => {
            const view = holding((each) => each.texts.some((text) => text.id === id));

            put({
                ...view,
                texts: view.texts.map((text) => (text.id === id ? { ...text, ...patch, color: color === undefined ? text.color : (color ?? undefined) } : text))
            });

            return null;
        },
        'canvas.arrange': (refs: Project.NodeRef[], layout: 'row' | 'column' | 'grid'): null => {
            const { view, nodes } = together(refs);
            const rects = arrangeRects(nodes, layout);

            put({
                ...view,
                nodes: view.nodes.map((node) => {
                    const rect = rects[nodes.indexOf(node)];

                    return rect === undefined ? node : { ...node, x: rect.x, y: rect.y };
                })
            });

            return null;
        },
        'canvas.group': (refs: Project.NodeRef[]): Project.NodeRef => {
            const { view, nodes } = together(refs);
            const group = { id: crypto.randomUUID(), kind: 'group' as const, title: 'Group', ...groupFrame(nodes)!, memberIds: nodes.map((node) => node.id) };

            put({ ...view, nodes: [...view.nodes, group] });

            return { id: group.id };
        }
    };
}
