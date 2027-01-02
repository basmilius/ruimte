import { expect, spyOn, test } from 'bun:test';
import type { ExtensionProject } from './extension-host.ts';
import { OpenProjects } from './open-projects.ts';

/* Projects whose lookup ends when the test says so, in the order they were asked. */
function openProjects(): { projects: OpenProjects; told: string[]; answer: (at: number, failure?: Error) => Promise<void> } {
    const told: string[] = [];
    const lookups: ReturnType<typeof Promise.withResolvers<ExtensionProject>>[] = [];
    const ids: string[] = [];
    const projects = new OpenProjects({
        describe: (projectId) => {
            const lookup = Promise.withResolvers<ExtensionProject>();

            lookups.push(lookup);
            ids.push(projectId);

            return lookup.promise;
        },
        opened: ({ id }) => void told.push(`opened ${id}`),
        closed: (projectId) => void told.push(`closed ${projectId}`)
    });

    return {
        projects,
        told,
        answer: async (at, failure) => {
            const id = ids[at] ?? '';

            if (failure === undefined) {
                lookups[at]?.resolve({ id, name: id, folder: `/work/${id}` });
            } else {
                lookups[at]?.reject(failure);
            }

            await new Promise((resolve) => setImmediate(resolve));
        }
    };
}

test('never tells that a project opened once it closed', async () => {
    const { projects, told, answer } = openProjects();

    projects.open('shop');
    projects.close('shop');
    await answer(0);

    expect(told).toEqual(['closed shop']);
});

test('tells a project that closed and opened again while it was looked up once', async () => {
    const { projects, told, answer } = openProjects();

    projects.open('shop');
    projects.close('shop');
    projects.open('shop');
    projects.open('shop');
    await answer(0);
    await answer(1);

    expect(told).toEqual(['closed shop', 'opened shop']);
});

test('lists what is still open, also beside a project it cannot read', async () => {
    const warned = spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
        const { projects, answer } = openProjects();

        projects.open('shop');
        projects.open('gone');
        projects.open('site');
        await answer(0);
        await answer(1);
        await answer(2);

        const listed = projects.list();

        await answer(3);
        await answer(4, new Error('No such folder'));
        projects.close('shop');
        await answer(5);

        expect((await listed).map(({ id }) => id)).toEqual(['site']);
    } finally {
        warned.mockRestore();
    }
});
