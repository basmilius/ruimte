import { DIAGRAM_LIMITS, type DiagramDocument } from '@adecore/diagram/protocol';
import { DRAWING_EDIT_LIMITS, type DrawingEdit } from '@adecore/drawing';
import type { DrawingElement } from '@adecore/drawing/protocol';
import type * as Project from '../../extension/project';

/*
 * What `drawings` and `diagrams` of the extension API hold a write to and answer, for the machine, the client and both test
 * hosts alike.
 */

// The most JSON one write of a drawing or a diagram holds, which lands in a file of `.ruimte`.
export const EXTENSION_SHEET_MAX_BYTES = 2 * 1024 * 1024;

function sizeProblem(written: object): string | null {
    return new TextEncoder().encode(JSON.stringify(written)).byteLength > EXTENSION_SHEET_MAX_BYTES
        ? `One write of a drawing or a diagram is at most ${EXTENSION_SHEET_MAX_BYTES} bytes as JSON`
        : null;
}

/* Why an edit is more than a drawing of `elements` elements takes, or null. */
export function drawingLimitProblem(elements: number, edit: DrawingEdit): string | null {
    const added = edit.add?.length ?? 0;
    const removed = edit.remove?.length ?? 0;

    if (added + removed + (edit.update?.length ?? 0) > DRAWING_EDIT_LIMITS.perEdit) {
        return `One edit touches at most ${DRAWING_EDIT_LIMITS.perEdit} elements`;
    }

    if (added > 0 && elements + added - removed > DRAWING_EDIT_LIMITS.elements) {
        return `A drawing holds at most ${DRAWING_EDIT_LIMITS.elements} elements`;
    }

    return sizeProblem(edit);
}

/* Why a diagram is more than one may hold, or null. */
export function diagramLimitProblem(diagram: Pick<Project.Diagram, 'nodes' | 'edges'>): string | null {
    return diagram.nodes.length > DIAGRAM_LIMITS.nodes || diagram.edges.length > DIAGRAM_LIMITS.edges
        ? `A diagram holds at most ${DIAGRAM_LIMITS.nodes} nodes and ${DIAGRAM_LIMITS.edges} edges`
        : sizeProblem(diagram);
}

/* An element as the API names its fields: the seed of its wobble and whether its box was dragged are Ruimte's own. */
export function extensionDrawingElementOf(element: DrawingElement): Project.DrawingElement {
    const { seed: _seed, ...rest } = element;

    if (rest.kind !== 'text') {
        return rest;
    }

    const { sized: _sized, ...text } = rest;

    return text;
}

export function extensionDiagramOf({ rev, meta, nodes, groups, edges }: DiagramDocument): Project.Diagram {
    return { rev, title: meta.title, direction: meta.direction, nodes, groups, edges };
}
