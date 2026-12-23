import {
    defineNodeContext,
    defineServer,
    inProject,
    type ExtensionErrorCode,
    type GitStatus,
    type NodeRef,
    type ProjectApi,
    type Result,
    type ViewRef
} from '@ruimte/extension/server';
import { withRelease } from '../shared/changelog';
import { describeChecklist, type Checklist, type Step } from '../shared/checklist';
import { withPicture, type Picture } from '../shared/diagram';
import { versionNames, type Commit, type Repository } from '../shared/release';

/** Why a step did not happen. The client has words for each; `machine` brings the words of Ruimte or git along as `detail`. */
export type Reason =
    | 'machine'
    | 'detached'
    | 'branch-exists'
    | 'changelog-changed'
    | 'changelog-outside'
    | 'hook'
    | 'nothing-new'
    | 'others-staged'
    | 'too-many-changes';

/** An answer of its own and no throw, since a throw reaches the client as `failed` with a message in one language. */
export type Outcome<Value> = { done: true; value: Value } | { done: false; reason: Reason; detail: string; written?: string };

/** The project a call is about. The ProjectInfo of the client may lack a folder, so it is no ProjectInfo here. */
export interface Place {
    id: string;
    folder: string;
}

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
const MOST_FOLDERS = 60;
const WRITES_OF_A_DIAGRAM = 3;

class Refusal extends Error {
    readonly reason: Reason;
    readonly detail: string;
    readonly written: string | undefined;

    constructor(reason: Reason, detail = '', written?: string) {
        super(detail);
        this.reason = reason;
        this.detail = detail;
        this.written = written;
    }
}

function take<Value>(result: Result<Value>, reasons: Partial<Record<ExtensionErrorCode, Reason>> = {}): Value {
    if (!result.ok) {
        throw new Refusal(reasons[result.error.code] ?? 'machine', result.error.message);
    }

    return result.value;
}

async function outcome<Value>(work: () => Promise<Value>): Promise<Outcome<Value>> {
    try {
        return { done: true, value: await work() };
    } catch (error) {
        if (error instanceof Refusal) {
            const { reason, detail, written } = error;

            return written === undefined ? { done: false, reason, detail } : { done: false, reason, detail, written };
        }

        throw error;
    }
}

function pathUnder(root: string, folder: string): string | null {
    const top = root.replaceAll('\\', '/').replace(/\/$/, '');
    const path = folder.replaceAll('\\', '/').replace(/\/$/, '');

    if (path === top) {
        return '';
    }

    return path.startsWith(`${top}/`) ? path.slice(top.length + 1) : null;
}

function describe(project: Place, folder: string, status: GitStatus & { root: string }): Repository {
    const absolute = folder === '.' ? project.folder : `${project.folder}/${folder}`;
    const under = pathUnder(status.root, absolute);

    return {
        folder,
        name: status.root.split(/[\\/]/).at(-1) ?? status.root,
        root: status.root,
        branch: status.branch,
        upstream: status.upstream,
        changelog: folder === '.' ? 'CHANGELOG.md' : `${folder}/CHANGELOG.md`,
        changelogInRepository: under === null ? null : under === '' ? 'CHANGELOG.md' : `${under}/CHANGELOG.md`
    };
}

function hasRoot(status: GitStatus): status is GitStatus & { root: string } {
    return status.repository && status.root !== null;
}

/** The repository the project folder is in, and those one folder down. */
async function findRepositories(project: Place, { files, git }: ProjectApi): Promise<Repository[]> {
    const own = take(await git.status());
    const folders = take(await files.list('.')).filter((entry) => entry.kind === 'directory');

    const below = await Promise.all(
        folders.slice(0, MOST_FOLDERS).map(async ({ path }) => ({
            path,
            status: await git.status({ repository: path })
        }))
    );

    const found = new Map<string, Repository>();

    if (hasRoot(own)) {
        found.set(own.root, describe(project, '.', own));
    }

    for (const { path, status } of below) {
        // A folder git cannot read, such as one without access, is no reason to show none of the others.
        if (status.ok && hasRoot(status.value) && !found.has(status.value.root)) {
            found.set(status.value.root, describe(project, path, status.value));
        }
    }

    return [...found.values()];
}

async function findRepository(project: Place, { git }: ProjectApi, folder: string): Promise<{ repository: Repository; status: GitStatus }> {
    const status = take(await git.status({ repository: folder }));

    if (!hasRoot(status)) {
        throw new Refusal('machine', `${folder} is in no git repository.`);
    }

    return { repository: describe(project, folder, status), status };
}

/** A commit takes everything that is staged, so it waits until only the changelog is. */
function refuseOthers(status: GitStatus, changelog: string): void {
    if (status.truncated) {
        throw new Refusal('too-many-changes');
    }

    const others = status.files.filter((file) => file.path !== changelog && (file.state === 'staged' || file.state === 'conflicted'));

    if (others.length > 0) {
        throw new Refusal('others-staged', others.map((file) => file.path).join(', '));
    }
}

async function drawIn({ diagrams }: ProjectApi, view: ViewRef, picture: Picture): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
        const diagram = await diagrams.read(view);

        if (!diagram.ok && diagram.error.code === 'not-found') {
            return false;
        }

        const written = await diagrams.write(view, withPicture(take(diagram), picture));

        if (written.ok || written.error.code !== 'conflict' || attempt === WRITES_OF_A_DIAGRAM) {
            take(written);

            return true;
        }
    }
}

defineNodeContext<Checklist>('checklist', (node) => [{ text: describeChecklist(node.data) }]);

const api = defineServer({
    /**
     * What a release would hold: the commits since the last version the checkout has. `pins` names another start per folder, or
     * null for the first commit, so a draft keeps its start once its own branch is the last version.
     */
    async survey(project: Place, folder: string, pins: Record<string, string | null>): Promise<Outcome<Survey>> {
        return outcome(async () => {
            const areas = inProject(project);
            const { git } = areas;
            const repositories = await findRepositories(project, areas);
            const repository = repositories.find((each) => each.folder === folder) ?? repositories[0] ?? null;

            if (repository === null) {
                return { repositories, repository, since: null, versions: [], commits: [], truncated: false };
            }

            const options = { repository: repository.folder, limit: MOST_COMMITS };
            const log = take(await git.log(options));
            const refs = take(await git.refs({ repository: repository.folder }));
            const reached = versionNames(log.flatMap((commit) => commit.refs));
            const versions = versionNames([...reached, ...refs.map((ref) => ref.name)]);
            const from = Object.hasOwn(pins, repository.folder) ? (pins[repository.folder] ?? null) : (reached[0] ?? versions[0] ?? null);
            const head = log[0]?.hash;

            // `log` cannot start at a commit, and cutting it off at a tag is wrong once a branch was merged.
            const side =
                from === null || head === undefined
                    ? { commits: log, truncated: log.length === MOST_COMMITS }
                    : take(await git.compare(from, head, options)).onlyInTo;

            return {
                repositories,
                repository,
                since: from,
                versions,
                commits: side.commits.map(({ hash, shortHash, subject }) => ({ hash, shortHash, subject })),
                truncated: side.truncated
            };
        });
    },

    /** Writes the notes into the changelog, stages that file and commits it. `written` is the version of the file an earlier try left. */
    async commitChangelog(
        project: Place,
        release: { folder: string; version: string; date: string; notes: string; written: string | null }
    ): Promise<Outcome<{ hash: string; branch: string; path: string }>> {
        return outcome(async () => {
            const areas = inProject(project);
            const { files, git } = areas;
            const { repository, status } = await findRepository(project, areas, release.folder);
            const path = repository.changelogInRepository;

            if (repository.branch === null) {
                throw new Refusal('detached');
            }

            if (path === null) {
                throw new Refusal('changelog-outside', repository.root);
            }

            refuseOthers(status, path);

            const read = await files.readText(repository.changelog, { version: true });
            const current = !read.ok && read.error.code === 'not-found' ? null : take(read);
            const dirty = status.files.some((file) => file.path === path);

            if (dirty && current?.version !== release.written) {
                throw new Refusal('changelog-changed', repository.changelog);
            }

            const text = withRelease(current?.text ?? '', release);

            if (!dirty && text === current?.text) {
                throw new Refusal('nothing-new', repository.changelog);
            }

            const written = take(await files.write(repository.changelog, text, current === null ? {} : { version: current.version }), {
                conflict: 'changelog-changed'
            });

            const options = { repository: release.folder };

            try {
                take(await git.stage([path], options));
                refuseOthers(take(await git.status(options)), path);

                const { hash } = take(await git.commit(`docs(changelog): release ${release.version}`, options), { refused: 'hook' });

                return { hash, branch: repository.branch, path: repository.changelog };
            } catch (error) {
                // The file stays as it was written, so the next try has to know that the change is ours.
                throw error instanceof Refusal ? new Refusal(error.reason, error.detail, written) : error;
            }
        });
    },

    async makeBranch(project: Place, release: { folder: string; name: string; from: string }): Promise<Outcome<{ commit: string }>> {
        return outcome(async () =>
            take(
                await inProject(project).git.createBranch(release.name, {
                    repository: release.folder,
                    from: release.from
                }),
                { exists: 'branch-exists' }
            )
        );
    },

    async publish(project: Place, release: { id: string; version: string; notes: string }): Promise<Outcome<{ number: number }>> {
        return outcome(async () => {
            const title = `Release notes ${release.version}`;

            const { version } = take(
                await inProject(project).artifacts.publish([{ name: `release-notes-${release.version}.md`, text: `# ${title}\n\n${release.notes.trim()}\n` }], {
                    title,
                    kind: 'report',
                    key: `slipway-${release.id}`
                })
            );

            return { number: version.number };
        });
    },

    /** The checklist of a release on any canvas of the project. */
    async checklist(project: Place, release: string): Promise<Outcome<NodeRef | null>> {
        return outcome(async () => {
            const nodes = take(await inProject(project).canvas.ownNodes<Checklist>({ type: 'checklist' }));
            const node = nodes.find((each) => each.data.release === release);

            return node === undefined ? null : { id: node.id };
        });
    },

    /** Brings the checklists and the diagram of a release up to date. `diagram` is false once its view is gone. */
    async follow(
        project: Place,
        release: { id: string; version: string; done: Step[]; diagram: { view: string; picture: Picture } | null }
    ): Promise<Outcome<{ diagram: boolean }>> {
        return outcome(async () => {
            const areas = inProject(project);

            for (const node of take(await areas.canvas.ownNodes<Checklist>({ type: 'checklist' }))) {
                if (node.data.release !== release.id) {
                    continue;
                }

                const data: Checklist = {
                    ...node.data,
                    version: release.version,
                    done: [...new Set([...node.data.done, ...release.done])]
                };

                take(await areas.canvas.update<Checklist>(node, { data }));
            }

            return {
                diagram: release.diagram !== null && (await drawIn(areas, { id: release.diagram.view }, release.diagram.picture))
            };
        });
    }
});

export type Api = typeof api;
export default api;
