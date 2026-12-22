import {
    defineProblemSource,
    defineServer,
    inProject,
    languageServers,
    log,
    onEvent,
    schedule,
    type FileProblems,
    type ProjectRef
} from '@ruimte/extension/server';
import { problemsIn } from './lint';
import { CHECKED, SKIPPED } from './service';

export const SOURCE = 'rules';

// Well under what Ruimte holds for one source, so a large project is checked in part and never refused whole.
const MAX_FILES = 300;

interface Following {
    /* Where the project is on the machine, which a file `client/` asks about is under. */
    folder: string;
    /* How many problems Lintel said each file has, which a later check takes back when it is clean or gone. */
    reported: Map<string, number>;
    stopWatching(): void;
    /* The check that runs, and what changed while it did: the files to check again, or `all`. */
    checking: Promise<void> | null;
    changed: Set<string> | 'all' | null;
}

// The projects a person has open, which are the ones Lintel checks.
const following = new Map<string, Following>();

defineProblemSource({ id: SOURCE, title: 'Lintel' });

/* A file Lintel reads, outside a folder a tool wrote or one whose name starts with a dot. */
function isChecked(path: string): boolean {
    const folders = path.split('/').slice(0, -1);

    return CHECKED.some((end) => path.endsWith(`.${end}`)) && !folders.some((name) => name.startsWith('.') || SKIPPED.includes(name));
}

async function sourceFiles(project: ProjectRef): Promise<string[]> {
    const found = await inProject(project).files.find({ extensions: CHECKED, limit: 5000 });

    return found.ok ? found.value.paths.filter(isChecked).slice(0, MAX_FILES) : [];
}

/* Checks the files it is given, or all of them, and reports only what changed of what it said before. */
async function checkOnce(project: ProjectRef, followed: Following, only: Set<string> | 'all'): Promise<void> {
    const { files, problems } = inProject(project);
    const paths = only === 'all' ? await sourceFiles(project) : [...only].filter(isChecked);
    const found: FileProblems[] = [];

    for (const path of paths) {
        const read = await files.readText(path);

        found.push({ path, problems: read.ok ? problemsIn(read.value) : [] });
    }

    const checked = new Set(paths);
    // A report with no problems takes back what was said of a file that is clean now, or gone.
    const gone = only === 'all' ? [...followed.reported.keys()].filter((path) => !checked.has(path)).map((path) => ({ path, problems: [] })) : [];
    const changed = [...found.filter((file) => file.problems.length > 0 || followed.reported.has(file.path)), ...gone];
    const reported = await problems.report(SOURCE, changed);

    if (!reported.ok) {
        log.error(`Lintel could not report what it found: ${reported.error.message}`);

        return;
    }

    for (const file of changed) {
        if (file.problems.length === 0) {
            followed.reported.delete(file.path);
        } else {
            followed.reported.set(file.path, file.problems.length);
        }
    }
}

/* One check of a project at a time: what changes while one runs is checked once it is done, however many changes there were. */
function check(projectId: string, paths: string[] | null): Promise<void> {
    const followed = following.get(projectId);

    if (followed === undefined) {
        return Promise.resolve();
    }

    if (paths === null || followed.changed === 'all') {
        followed.changed = 'all';
    } else {
        followed.changed = new Set([...(followed.changed ?? []), ...paths]);
    }

    if (followed.checking !== null) {
        return followed.checking;
    }

    const run = async (): Promise<void> => {
        while (followed.changed !== null && following.get(projectId) === followed) {
            const only = followed.changed;

            followed.changed = null;
            await checkOnce({ id: projectId }, followed, only);
        }

        followed.checking = null;
    };

    followed.checking = run().catch((e: unknown) => {
        followed.checking = null;
        log.error('Lintel could not check the project:', e);
    });

    return followed.checking;
}

onEvent('project.opened', ({ project }) => {
    if (following.has(project.id)) {
        return;
    }

    const followed: Following = { folder: project.folder, reported: new Map(), stopWatching: () => undefined, checking: null, changed: null };

    following.set(project.id, followed);
    void inProject(project)
        .files.watch('.', (change) => void check(project.id, change.paths))
        .then((watching) => {
            if (!watching.ok) {
                log.error(`Lintel does not follow the files of ${project.name}: ${watching.error.message}`);
            } else if (following.get(project.id) === followed) {
                followed.stopWatching = watching.value;
            } else {
                watching.value();
            }
        });
    void check(project.id, null);
});

onEvent('project.closed', ({ project }) => {
    following.get(project.id)?.stopWatching();
    following.delete(project.id);
    void inProject(project).problems.clear(SOURCE);
});

// A change the watch missed, such as one on a disk that reports none, is found within five minutes.
schedule({
    id: 'check-again',
    every: '5m',
    run: async () => {
        for (const projectId of following.keys()) {
            await check(projectId, null);
        }
    }
});

const api = defineServer({
    /* How much Lintel found in a project a person has open, once the check that runs is done; null for any other project. */
    async found(projectId: string) {
        const followed = following.get(projectId);

        if (followed === undefined) {
            return null;
        }

        await followed.checking;

        return { files: followed.reported.size, problems: [...followed.reported.values()].reduce((sum, count) => sum + count, 0) };
    },
    /*
     * The lines of one file the rules find something on, for the margin of its editor: read now, so a file saved a
     * moment ago answers as it is. Nothing for a file outside the open projects or one Lintel does not check.
     */
    async marks(path: string) {
        const at = path.replaceAll('\\', '/');
        const open = [...following].find(([, followed]) => at.startsWith(`${followed.folder.replaceAll('\\', '/')}/`));

        if (open === undefined || !CHECKED.some((end) => at.endsWith(`.${end}`))) {
            return [];
        }

        const [projectId, followed] = open;
        const read = await inProject({ id: projectId }).files.readText(at.slice(followed.folder.length + 1));

        return (read.ok ? problemsIn(read.value) : []).map((problem) => ({ line: problem.line, severity: problem.severity }));
    },
    /*
     * Adds a server for the `.lintel` files `client/` defines as a language, listed in Settings like one a person
     * added. Lintel ships no server, so the program only echoes; null once it is added, or why it was not.
     */
    async addConfigServer() {
        const added = await languageServers.add({ name: 'Lintel config', command: 'cat', languages: ['lintel'], patterns: ['*.lintel', 'Lintelfile'] });

        return added.ok ? null : added.error.message;
    }
});

export type LintelServer = typeof api;
export default api;
