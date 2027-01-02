import { diagramLimitProblem, diagramProblemIn } from '@ruimte/contracts';
import { callMachineSaved, windowSaved, type ProjectCallHost, type WindowCalls } from '@/extensions/host/project/calls';
import { currentProjectId } from '@/extensions/host/project/scope';
import { Refused } from '@/extensions/host/refused';
import { liveDiagram, type DiagramState } from '@/state/diagram';
import { diagramClient } from '@/workspace/connections';
import type * as PublicClient from '../../../../../../packages/extension/client';

/*
 * The drawings of the project. The machine reads and edits them all: an edit lands in a drawing on screen as one step a person
 * can undo, on top of what they drew meanwhile.
 */
export function drawingsCalls({ id }: ProjectCallHost): WindowCalls<'drawings'> {
    return {
        'drawings.read': (view) => callMachineSaved(id, 'drawings.read', [view]) as Promise<PublicClient.Drawing>,
        'drawings.edit': (view, edit) => callMachineSaved(id, 'drawings.edit', [view, edit]) as Promise<{ rev: number; added: string[] }>
    };
}

function onScreen(viewId: string): DiagramState | null {
    const state = liveDiagram(viewId);

    return state?.viewId === viewId && !state.loading ? state : null;
}

function assertDiagram(diagram: PublicClient.Diagram): void {
    const tooMuch = diagramLimitProblem(diagram);

    if (tooMuch !== null) {
        throw new Refused('limit', tooMuch);
    }

    const problem = diagramProblemIn(diagram);

    if (problem !== null) {
        throw new Refused('refused', problem);
    }
}

export function diagramsCalls({ id }: ProjectCallHost): WindowCalls<'diagrams'> {
    return {
        'diagrams.read': (view) => callMachineSaved(id, 'diagrams.read', [view]) as Promise<PublicClient.Diagram>,
        /* A diagram on screen is written there: one the machine wrote would take the person's steps back with it. */
        'diagrams.write': async (view, diagram) => {
            currentProjectId();
            assertDiagram(diagram);
            await windowSaved();

            const live = onScreen(view.id);

            if (live === null) {
                return (await callMachineSaved(id, 'diagrams.write', [view, diagram])) as { rev: number };
            }

            const { rev, title, direction, nodes, groups, edges } = diagram;

            if (live.rev !== rev || live.dirty || live.conflict !== null) {
                throw new Refused('conflict', `The diagram is at rev ${live.rev}, the write was based on ${rev}`);
            }

            live.replaceContent({ meta: { title, direction }, nodes, groups, edges });
            await diagramClient.flush();

            const written = onScreen(view.id);

            if (written !== null && (written.dirty || written.conflict !== null)) {
                throw written.conflict === null
                    ? new Refused('unavailable', 'The diagram changed on screen and could not be saved yet')
                    : new Refused('conflict', 'The diagram changed while it was written');
            }

            return { rev: written?.rev ?? rev + 1 };
        }
    };
}
