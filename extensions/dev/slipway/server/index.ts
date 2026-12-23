import {
    callerProject,
    defineNodeContext,
    defineServer,
    ExtensionError,
    inProject,
    storage,
    unwrap,
    type GitRepository,
    type NodeRef,
    type ProjectApi,
    type ProjectRef,
    type ViewRef
} from '@ruimte/extension/server';
import { withRelease } from '../shared/changelog';
import { describeChecklist, type Checklist, type Step } from '../shared/checklist';
import { withPicture, type Picture } from '../shared/diagram';
import { versionNames, type Commit, type Repository } from '../shared/release';

export interface Survey {
    repositories: Repository[];
    repository: Repository | null;
    since: string | null;
    versions: string[];
    commits: Commit[];
    /** There are more commits than one call of git answers. */
    truncated: boolean;
}

const MOST_COMMITS = 1000;
const MOST_TRIES = 3;

/** The project the window that called has in front. */
function caller(): ProjectRef {
    const project = callerProject();

    if (project === null) {
        throw new ExtensionError('no-project', { t: 'empty.noFolder' });
    }

    return project;
}

function describe({ folder, name, root, branch }: GitRepository): Repository {
    return {
        folder,
        name,
        branch,
        changelog: folder === '.' ? 'CHANGELOG.md' : `${folder}/CHANGELOG.md`,
        startsAbove: root.split('/')[0] === '..'
    };
}

/** Where the version of a changelog is kept that Slipway wrote and could not commit, so the next try knows the change for its own. */
function writtenKey(project: ProjectRef, path: string): string {
    return `written.${project.id}.${path}`;
}

async function drawIn({ diagrams }: ProjectApi, view: ViewRef, picture: Picture): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
        const diagram = await diagrams.read(view);

        if (!diagram.ok && diagram.error.code === 'not-found') {
            return false;
        }

        const written = await diagrams.write(view, withPicture(unwrap(diagram), picture));

        if (written.ok || written.error.code !== 'conflict' || attempt === MOST_TRIES) {
            unwrap(written);

            return true;
        }
    }
}

/** Ticks what is done on each checklist of the release, without undoing what a person ticks meanwhile. */
async function tick({ canvas }: ProjectApi, release: { id: string; version: string; done: Step[] }): Promise<void> {
    for (let attempt = 1; ; attempt++) {
        const nodes = unwrap(await canvas.ownNodes<Checklist>({ type: 'checklist' })).filter((node) => node.data.release === release.id);

        const updates = await Promise.all(
            nodes.map((node) =>
                canvas.update<Checklist>(node, {
                    data: { ...node.data, version: release.version, done: [...new Set([...node.data.done, ...release.done])] },
                    version: node.version
                })
            )
        );

        const failed = updates.find((update) => !update.ok);

        if (failed === undefined) {
            return;
        }

        if (failed.ok || failed.error.code !== 'conflict' || attempt === MOST_TRIES) {
            unwrap(failed);

            return;
        }
    }
}

defineNodeContext<Checklist>('checklist', (node) => [{ text: describeChecklist(node.data) }]);

const api = defineServer({
    /**
     * What a release would hold: the commits since the last version the checkout has. `pins` names another start per folder, or
     * null for the first commit, so a draft keeps its start once its own branch is the last version.
     */
    async survey(folder: string, pins: Record<string, string | null>): Promise<Survey> {
        const { git } = inProject(caller());
        const repositories = unwrap(await git.repositories()).map(describe);
        const repository = repositories.find((each) => each.folder === folder) ?? repositories[0] ?? null;

        if (repository === null) {
            return { repositories, repository, since: null, versions: [], commits: [], truncated: false };
        }

        const options = { repository: repository.folder, limit: MOST_COMMITS };
        const [logged, tagged, branched] = await Promise.all([git.log(options), git.tags(options), git.refs(options)]);
        const log = unwrap(logged);
        const reached = versionNames(log.flatMap((commit) => commit.refs.map((ref) => ref.name)));
        const versions = versionNames([...unwrap(tagged), ...unwrap(branched)].map((ref) => ref.name));
        const from = Object.hasOwn(pins, repository.folder) ? (pins[repository.folder] ?? null) : (reached[0] ?? versions[0] ?? null);
        const head = log[0]?.hash;

        // `log` cannot start at a commit, and cutting it off at a tag is wrong once a branch was merged.
        const side =
            from === null || head === undefined
                ? { commits: log, truncated: log.length === MOST_COMMITS }
                : unwrap(await git.compare(from, head, options)).onlyInTo;

        return {
            repositories,
            repository,
            since: from,
            versions,
            commits: side.commits.map(({ hash, shortHash, subject }) => ({ hash, shortHash, subject })),
            truncated: side.truncated
        };
    },

    /** Writes the notes into the changelog and commits that file alone. */
    async commitChangelog(release: {
        repository: string;
        path: string;
        version: string;
        date: string;
        notes: string;
    }): Promise<{ hash: string; branch: string; upstream: string | null }> {
        const project = caller();
        const { files, git } = inProject(project);
        const { repository, path } = release;
        const { branch, upstream, files: changes } = unwrap(await git.status({ repository }));

        if (branch === null) {
            throw new ExtensionError('refused', { t: 'refused.detached' });
        }

        const changed = new ExtensionError('conflict', { t: 'refused.changelogChanged', values: { path } });
        const key = writtenKey(project, path);
        const read = await files.readText(path, { version: true });
        const current = !read.ok && read.error.code === 'not-found' ? null : unwrap(read);
        const dirty = changes.some((file) => file.path === path);

        if (dirty && current?.version !== unwrap(await storage.machine.get<string>(key))) {
            throw changed;
        }

        const text = withRelease(current?.text ?? '', release);

        if (!dirty && text === current?.text) {
            throw new ExtensionError('refused', { t: 'refused.nothingNew', values: { path } });
        }

        const written = await files.write(path, text, current === null ? {} : { version: current.version });

        if (!written.ok && written.error.code === 'conflict') {
            throw changed;
        }

        unwrap(await storage.machine.set(key, unwrap(written)));

        const committed = await git.commit(`docs(changelog): release ${release.version}`, { repository, paths: [path] });

        if (!committed.ok && committed.error.code === 'refused') {
            throw new ExtensionError('refused', { t: 'refused.hook', values: { detail: committed.error.message } });
        }

        const { hash } = unwrap(committed);
        await storage.machine.delete(key);

        return { hash, branch, upstream };
    },

    async makeBranch(release: { repository: string; name: string; from: string }): Promise<void> {
        const { repository, name, from } = release;
        const made = await inProject(caller()).git.createBranch(name, { repository, from });

        if (!made.ok && made.error.code === 'exists') {
            throw new ExtensionError('exists', { t: 'refused.branchExists' });
        }

        unwrap(made);
    },

    async publish(release: { id: string; version: string; notes: string }): Promise<{ number: number }> {
        const title = `Release notes ${release.version}`;

        const { version } = unwrap(
            await inProject(caller()).artifacts.publish([{ name: `release-notes-${release.version}.md`, text: `# ${title}\n\n${release.notes.trim()}\n` }], {
                title,
                kind: 'report',
                key: `slipway-${release.id}`
            })
        );

        return { number: version.number };
    },

    /** The checklist of a release on any canvas of the project. */
    async checklist(release: string): Promise<NodeRef | null> {
        const nodes = unwrap(await inProject(caller()).canvas.ownNodes<Checklist>({ type: 'checklist' }));
        const node = nodes.find((each) => each.data.release === release);

        return node === undefined ? null : { id: node.id };
    },

    /** Brings the checklists and the diagram of a release up to date. `diagram` is false once its view is gone. */
    async follow(release: { id: string; version: string; done: Step[]; diagram: { view: string; picture: Picture } | null }): Promise<{ diagram: boolean }> {
        const areas = inProject(caller());

        await tick(areas, release);

        return {
            diagram: release.diagram !== null && (await drawIn(areas, { id: release.diagram.view }, release.diagram.picture))
        };
    }
});

export type Api = typeof api;
export default api;
