import { EXTENSION_PROBLEM_FILES, EXTENSION_PROBLEMS_PER_FILE } from '@ruimte/contracts';
import { problemSourceRefusal } from '../policy.ts';
import { ExtensionRefusal } from '../refusal.ts';
import type { ProjectCallContext, ProjectCallHandlers } from './call.ts';

function assertSource({ extension, grant }: ProjectCallContext, source: string): void {
    if (grant.manifest === null) {
        throw new ExtensionRefusal('unavailable', `No extension ${extension} on this machine`);
    }

    const refused = problemSourceRefusal(grant.manifest, source, grant.proposedAllowed);

    if (refused !== null) {
        throw new ExtensionRefusal(refused.code, refused.message);
    }
}

export const problemsCalls: ProjectCallHandlers<'problems'> = {
    'problems.report': async (context, source, files) => {
        const { extension, projectId, server, grant, machine } = context;

        if (files.length > EXTENSION_PROBLEM_FILES || files.some((file) => file.problems.length > EXTENSION_PROBLEMS_PER_FILE)) {
            throw new ExtensionRefusal(
                'limit',
                `A source reports at most ${EXTENSION_PROBLEMS_PER_FILE} problems per file and ${EXTENSION_PROBLEM_FILES} files at once`
            );
        }

        assertSource(context, source);

        const title = server?.problemSource(source);

        if (title === undefined) {
            throw new ExtensionRefusal('not-found', `${extension} lists the problem source ${source} and did not define it`);
        }

        await machine.problems().report({ extension, id: source, title }, projectId, files);

        // A turn off that came between let go of what the extension reported before this landed.
        try {
            grant.check();
        } catch (e) {
            machine.problems().drop(extension);

            throw e;
        }
    },
    'problems.clear': (context, source) => {
        assertSource(context, source);
        context.machine.problems().clear(context.extension, source, context.projectId);
    }
};
