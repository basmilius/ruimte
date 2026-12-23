import { ExtensionRefusal } from '../refusal.ts';
import type { ProjectCallContext } from './call.ts';

/* A node or a view of a file hands its viewer the text, so it holds to the project as a read does. */
export async function assertProjectFile(context: ProjectCallContext, path: string): Promise<void> {
    const kind = await context.machine.files().check(context.projectId, path);

    if (kind !== 'file') {
        throw new ExtensionRefusal(kind === 'missing' ? 'not-found' : 'refused', `${path} is ${kind === 'missing' ? 'not there' : 'a folder'}`);
    }
}
