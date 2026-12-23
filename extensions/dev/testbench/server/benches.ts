import { inProject, log, serverEvents, storage, type ProjectRef } from '@ruimte/extension/server';
import { failuresOf, problemsOf } from './results';
import type { Bench, Events, ProjectAt } from './types';

const PROBLEM_SOURCE = 'tests';
const events = serverEvents<Events>();
const loading = new Map<string, Promise<Bench>>();
const benches = new Map<string, Bench>();

function keyOf(project: ProjectRef): string {
    return `project:${project.id}`;
}

async function load(project: ProjectAt): Promise<Bench> {
    const kept = await storage.machine.get<Bench>(keyOf(project));
    const bench = {
        ...((kept.ok ? kept.value : undefined) ?? { results: [], running: null, last: null, terminal: null }),
        folder: project.folder
    };

    benches.set(project.id, bench);

    return bench;
}

/** What is known of a project, read from storage the first time. */
export async function benchOf(project: ProjectAt): Promise<Bench> {
    const loaded = loading.get(project.id) ?? load(project);

    loading.set(project.id, loaded);

    const first = await loaded;

    return benches.get(project.id) ?? first;
}

/** The bench a file on the machine belongs to: that of the deepest project folder around it. */
export function benchAround(path: string): { project: ProjectAt; bench: Bench } | null {
    const [deepest] = [...benches]
        .filter(([, bench]) => path.startsWith(`${bench.folder}/`))
        .toSorted(([, left], [, right]) => right.folder.length - left.folder.length);

    return deepest === undefined ? null : { project: { id: deepest[0], folder: deepest[1].folder }, bench: deepest[1] };
}

export function announce(project: ProjectRef, bench: Bench): void {
    events.emit('results.changed', { project: project.id, failing: failuresOf(bench.results).length });
}

export async function change(project: ProjectAt, patch: Partial<Omit<Bench, 'folder'>>): Promise<Bench> {
    const next = { ...(await benchOf(project)), ...patch };

    benches.set(project.id, next);

    const kept = await storage.machine.set(keyOf(project), next);

    if (!kept.ok) {
        log.error(`The results were not kept: ${kept.error.message}`);
    }

    announce(project, next);

    return next;
}

export async function reportProblems(project: ProjectRef, bench: Bench, before: Bench['results']): Promise<void> {
    const reported = await inProject(project).problems.report(PROBLEM_SOURCE, problemsOf(bench.results, before));

    if (!reported.ok) {
        log.error(`The failing tests are not in Problems: ${reported.error.message}`);
    }
}
