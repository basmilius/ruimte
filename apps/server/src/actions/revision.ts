import { ActionRefusal, revisionConflict, type ActionName, type ActionCall } from '@ruimte/actions';
import type { ServerActionContext } from './context.ts';

/*
 * The daemon's actions whose document is the project file. The others write a plan, a task, a
 * diagram's own file, a page or a message, none of which has a revision a caller reads first.
 */
export const PROJECT_WRITES: ReadonlySet<ActionName> = new Set<ActionName>([
    'view.create',
    'view.rename',
    'view.duplicate',
    'view.setIcon',
    'view.setImage',
    'flag.set',
    'view.move',
    'view.delete',
    'node.create',
    'node.createMany',
    'node.duplicate',
    'canvasText.create',
    'node.rename',
    'node.renameMany',
    'node.delete',
    'node.update',
    'node.updateMany',
    'node.setColor',
    'group.create',
    'node.arrange',
    'node.layout',
    'canvas.moveToView',
    'link.create',
    'link.delete',
    'link.deleteMany',
    'agent.start',
    'team.start',
    'browser.navigate'
]);

/*
 * Refuses before anything happens, so a start that makes a worktree first makes none. The write
 * itself checks again under the lock (`serverActionCall`), which is what closes the gap in between.
 */
export async function checkProjectRevision(
    name: ActionName,
    _input: unknown,
    call: ActionCall<ServerActionContext> & { expectedRevision: number }
): Promise<void> {
    if (!PROJECT_WRITES.has(name)) {
        throw new ActionRefusal('no-revision', `${name} writes no project file, so it takes no revision`);
    }
    const current = await call.context.host.projects.revision(call.context.place.projectId);
    if (current !== call.expectedRevision) {
        throw revisionConflict('The project', call.expectedRevision, current);
    }
}
