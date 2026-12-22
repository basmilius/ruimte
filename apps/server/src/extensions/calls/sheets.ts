import { diagramLimitProblem, drawingLimitProblem, extensionDiagramOf, extensionDrawingElementOf } from '@ruimte/contracts';
import type { ViewRef } from '../../../../../packages/extension/project';
import { systemMint } from '../../actions/drawing-actions.ts';
import { ExtensionRefusal } from '../refusal.ts';
import { folderOf, type ProjectCallContext, type ProjectCallHandlers } from './call.ts';

function assertFits(problem: string | null): void {
    if (problem !== null) {
        throw new ExtensionRefusal('limit', problem);
    }
}

async function documentOf<Document>(
    context: ProjectCallContext,
    store: { read(projectId: string, viewId: string): Promise<Document | null> },
    kind: 'drawing' | 'diagram',
    view: ViewRef
): Promise<Document> {
    folderOf(context);

    const document = await store.read(context.projectId, view.id);

    if (document === null) {
        throw new ExtensionRefusal('not-found', `${view.id} is no ${kind} of this project that can be read`);
    }

    return document;
}

export const drawingsCalls: ProjectCallHandlers<'drawings'> = {
    'drawings.read': async (context, view) => {
        const { rev, elements } = await documentOf(context, context.machine.drawings(), 'drawing', view);

        return { rev, elements: elements.map(extensionDrawingElementOf) };
    },
    'drawings.edit': async (context, view, { rev, ...edit }) => {
        const drawings = context.machine.drawings();

        assertFits(drawingLimitProblem((await documentOf(context, drawings, 'drawing', view)).elements.length, edit));
        context.grant.check();

        const edited = await drawings.edit(context.projectId, view.id, rev, edit, { dryRun: false, mint: systemMint() });

        return { rev: edited.rev, added: edited.added };
    }
};

export const diagramsCalls: ProjectCallHandlers<'diagrams'> = {
    'diagrams.read': async (context, view) => extensionDiagramOf(await documentOf(context, context.machine.diagrams(), 'diagram', view)),
    'diagrams.write': async (context, view, diagram) => {
        folderOf(context);
        assertFits(diagramLimitProblem(diagram));

        const { rev, title, direction, nodes, groups, edges } = diagram;

        return { rev: await context.machine.diagrams().write(context.projectId, view.id, { meta: { title, direction }, nodes, groups, edges }, rev) };
    }
};
