import {
    callerProject,
    defineAgentTool,
    defineProblemSource,
    defineServer,
    ExtensionError,
    inProject,
    log,
    onEvent,
    unwrap,
    type ProjectRef
} from '@ruimte/extension/server';
import { TEST_FILE_GLOBS } from '../shared/test-files';
import { announce, benchOf, reportProblems } from './benches';
import { briefFor } from './brief';
import { failuresOf, tellFailures } from './results';
import { resume, start, stop } from './runner';
import { declarationAt, lineOfTest } from './source';
import type { Brief, Overview, ProjectAt, Scope } from './types';

const MAX_FILES = 2000;

defineProblemSource({ id: 'tests', title: 'Testbench' });

defineAgentTool<{ file?: string }>({
    id: 'failures',
    description:
        'Lists the tests of this project that failed when they last ran, each with its file, line and output. It runs nothing. Name a file to read only that one.',
    parameters: {
        type: 'object',
        properties: {
            file: { type: 'string', description: 'A test file, relative to the project folder' }
        }
    },
    run: async ({ file }, { project }) => tellFailures(await benchOf(project), file)
});

async function restore(project: ProjectRef): Promise<void> {
    await resume(project, await benchOf(project));

    const bench = await benchOf(project);

    if (failuresOf(bench.results).length > 0) {
        await reportProblems(project, bench, []);
    }

    announce(project, bench);
}

onEvent('project.opened', ({ project }) => {
    restore(project).catch((error: unknown) => log.error('The last results did not come back', error));
});

/** The project the window that called has in front. */
function caller(): ProjectAt {
    const project = callerProject();

    if (project === null || project.folder === null) {
        throw new ExtensionError('no-project', { t: 'error.noFolder' });
    }

    return { id: project.id, folder: project.folder };
}

const api = defineServer({
    async overview(): Promise<Overview> {
        const project = caller();
        const bench = await benchOf(project);
        const { paths, truncated } = unwrap(await inProject(project).files.find({ globs: TEST_FILE_GLOBS, limit: MAX_FILES }));

        return { files: paths, truncated, ...bench };
    },

    async run(scope: Scope): Promise<void> {
        await start(caller(), scope);
    },

    async runAt(path: string, line: number): Promise<void> {
        const project = caller();
        const declaration = declarationAt(unwrap(await inProject(project).files.readText(path)), line);

        if (declaration === null) {
            throw new ExtensionError('not-found', { t: 'error.noTestHere' });
        }

        await start(project, { kind: 'test', path, name: declaration.name });
    },

    async stop(): Promise<void> {
        await stop(caller());
    },

    async failing(): Promise<number> {
        return failuresOf((await benchOf(caller())).results).length;
    },

    /** The lines of the failing tests in a file of the project. */
    async marks(path: string): Promise<number[]> {
        const project = caller();
        const failures = failuresOf((await benchOf(project)).results).filter((result) => result.file === path);

        if (failures.length === 0) {
            return [];
        }

        const text = unwrap(await inProject(project).files.readText(path));
        const lines = failures.map((failure) => lineOfTest(text, failure.name, failure.line)).filter((line) => line !== null);

        return [...new Set(lines)];
    },

    async brief(id: string): Promise<Brief> {
        const project = caller();
        const failure = failuresOf((await benchOf(project)).results).find((result) => result.id === id);

        if (failure === undefined) {
            throw new ExtensionError('not-found', { t: 'error.noFailure' });
        }

        return briefFor(failure, inProject(project).git);
    }
});

export type Api = typeof api;
export default api;
