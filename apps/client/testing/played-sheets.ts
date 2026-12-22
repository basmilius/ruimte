import { diagramProblemIn } from '@adecore/diagram/protocol';
import { applyDrawingEdit } from '@adecore/drawing';
import type { DrawingElement } from '@adecore/drawing/protocol';
import type { ExtensionErrorCode } from '@ruimte/contracts';
import { diagramLimitProblem, drawingLimitProblem, extensionDrawingElementOf } from '@ruimte/contracts/extension-sheets';
import type * as Project from '../../../packages/extension/project';

type Refuse = (code: ExtensionErrorCode, message: string) => Error;

/*
 * The drawings and diagrams of a machine that is played, for what an extension asks of them. It holds a write to its rev alone;
 * the stores of the machine have tests of their own.
 */
export function playedSheets(kindOf: (viewId: string) => string | undefined, refuse: Refuse) {
    const drawings = new Map<string, { rev: number; elements: DrawingElement[] }>();
    const diagrams = new Map<string, Project.Diagram>();
    const assertKind = (view: Project.ViewRef, kind: string): void => {
        if (kindOf(view.id) !== kind) {
            throw refuse('not-found', `${view.id} is no ${kind}`);
        }
    };
    const assertFits = (problem: string | null): void => {
        if (problem !== null) {
            throw refuse('limit', problem);
        }
    };
    const assertRev = (current: number, rev: number): void => {
        if (current !== rev) {
            throw refuse('conflict', `It is at rev ${current}, the write was based on ${rev}`);
        }
    };
    const drawingOf = (view: Project.ViewRef) => {
        assertKind(view, 'drawing');

        return drawings.get(view.id) ?? { rev: 0, elements: [] };
    };
    const diagramOf = (view: Project.ViewRef): Project.Diagram => {
        assertKind(view, 'diagram');

        return diagrams.get(view.id) ?? { rev: 0, title: '', direction: 'right', nodes: [], groups: [], edges: [] };
    };

    return {
        'drawings.read'(view: Project.ViewRef): Project.Drawing {
            const { rev, elements } = drawingOf(view);

            return { rev, elements: elements.map(extensionDrawingElementOf) };
        },
        'drawings.edit'(view: Project.ViewRef, { rev, ...edit }: Project.DrawingEdit): { rev: number; added: string[] } {
            const drawing = drawingOf(view);

            assertFits(drawingLimitProblem(drawing.elements.length, edit));
            assertRev(drawing.rev, rev);

            const applied = applyDrawingEdit(drawing.elements, edit, { id: () => crypto.randomUUID(), seed: () => 1 });

            if (!applied.ok) {
                throw refuse('refused', applied.problems[0]!.message);
            }

            drawings.set(view.id, { rev: rev + 1, elements: applied.elements });

            return { rev: rev + 1, added: applied.added };
        },
        'diagrams.read': diagramOf,
        'diagrams.write'(view: Project.ViewRef, diagram: Project.Diagram): { rev: number } {
            const { rev } = diagramOf(view);
            const problem = diagramProblemIn(diagram);

            assertFits(diagramLimitProblem(diagram));

            if (problem !== null) {
                throw refuse('refused', problem);
            }

            assertRev(rev, diagram.rev);
            diagrams.set(view.id, { ...diagram, rev: rev + 1 });

            return { rev: rev + 1 };
        }
    };
}
