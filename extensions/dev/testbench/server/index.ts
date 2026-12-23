import { defineAgentTool, defineProblemSource, defineServer, inProject, log, onEvent, unwrap } from '@ruimte/extension/server';
import { TEST_FILE_GLOBS } from '../shared/test-files';
import { announce, benchAround, benchOf, reportProblems } from './benches';
import { briefFor } from './brief';
import { failuresOf, tellFailures } from './results';
import { follow, start, stop } from './runner';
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

async function restore(project: ProjectAt): Promise<void> {
    const bench = await benchOf(project);

    if (bench.running !== null) {
        follow(project, bench.running);
    }

    if (failuresOf(bench.results).length > 0) {
        await reportProblems(project, bench, []);
    }

    announce(project, bench);
}

onEvent('project.opened', ({ project }) => {
    restore(project).catch((error: unknown) => log.error('The last results did not come back', error));
});

const api = defineServer({
    async overview(project: ProjectAt): Promise<Overview> {
        const { results, running, last, terminal } = await benchOf(project);
        const { paths, truncated } = unwrap(await inProject(project).files.find({ globs: TEST_FILE_GLOBS, limit: MAX_FILES }));

        return { files: paths, truncated, results, running, last, terminal };
    },

    async run(project: ProjectAt, scope: Scope): Promise<void> {
        await start(project, scope);
    },

    async runAt(project: ProjectAt, path: string, line: number): Promise<void> {
        const declaration = declarationAt(unwrap(await inProject(project).files.readText(path)), line);

        if (declaration === null) {
            throw new Error('error.noTestHere');
        }

        await start(project, { kind: 'test', path, name: declaration.name });
    },

    async stop(project: ProjectAt): Promise<void> {
        await stop(project);
    },

    async failing(project: ProjectAt): Promise<number> {
        return failuresOf((await benchOf(project)).results).length;
    },

    /** The lines of the failing tests in a file, by its path on the machine, which is all an editor tells of it. */
    async marks(path: string): Promise<number[]> {
        const around = benchAround(path);

        if (around === null) {
            return [];
        }

        const { project, bench } = around;
        const relative = path.slice(bench.folder.length + 1);
        const failures = failuresOf(bench.results).filter((result) => result.file === relative);

        if (failures.length === 0) {
            return [];
        }

        const text = unwrap(await inProject(project).files.readText(relative));
        const lines = failures.map((failure) => lineOfTest(text, failure.name, failure.line)).filter((line) => line !== null);

        return [...new Set(lines)];
    },

    async brief(project: ProjectAt, id: string): Promise<Brief> {
        const failure = failuresOf((await benchOf(project)).results).find((result) => result.id === id);

        if (failure === undefined) {
            throw new Error('error.noFailure');
        }

        return briefFor(failure, inProject(project).git);
    }
});

export type Api = typeof api;
export default api;
