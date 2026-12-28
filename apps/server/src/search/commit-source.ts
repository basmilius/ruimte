import type { GitRepo, ProjectSearchHit, ProjectSearchResult } from '@ruimte/contracts';
import { FIELD, GitError, readGit } from '../git/run.ts';
import { mapLimited } from '../map-limited.ts';
import type { SearchSource, SourceFound, SourceSearch } from './project-search.ts';
import { titleMatcher, unmarked } from './title-match.ts';

/* The newest commits of a repository that are searched; a longer history says that there is more. */
export const SEARCHED_COMMITS = 20_000;
const PARALLEL_REPOS = 4;
/* Git's own shortest abbreviation, below which a word such as `add` would name commits. */
const HASH = /^[0-9a-f]{4,64}$/;

interface Commit {
    hash: string;
    shortHash: string;
    at: number;
    subject: string;
}

interface History {
    refs: string;
    commits: Promise<{ commits: Commit[]; more: boolean }>;
}

interface CommitSourceDeps {
    reposOf(projectId: string): Promise<readonly Pick<GitRepo, 'path' | 'label'>[]>;
    /* The titles of the chats each of these commits came from; one nobody knows a chat of is left out. */
    chatsOf(cwd: string, hashes: readonly string[]): Promise<ReadonlyMap<string, string[]>>;
}

/*
 * The commits on the local branches of every repository of the project, by subject and by the start of their hash. The
 * subjects are read once and again only after a branch moved, so a word typed letter by letter walks the history once.
 */
export class CommitSource implements SearchSource {
    private readonly deps: CommitSourceDeps;
    private readonly histories = new Map<string, History>();

    constructor(deps: CommitSourceDeps) {
        this.deps = deps;
    }

    async find({ projectId, query, limit, stopped }: SourceSearch): Promise<SourceFound> {
        const failed: ProjectSearchResult['failed'] = [];
        const seen = new Set<string>();
        const perRepo = await mapLimited(await this.deps.reposOf(projectId), PARALLEL_REPOS, async ({ path, label }) => {
            if (stopped()) {
                return { hits: [], more: false };
            }

            try {
                return await this.inRepo(path, query, limit);
            } catch {
                failed.push({ title: label, reason: 'The commits could not be read' });

                return { hits: [], more: false };
            }
        });
        const hits = perRepo
            .flatMap((found) => found.hits)
            // Two checkouts of one repository hold the same branches.
            .filter(({ hash }) => !seen.has(hash) && seen.add(hash));

        return { hits, truncated: perRepo.some((found) => found.more), failed };
    }

    release(): void {
        this.histories.clear();
    }

    private async inRepo(cwd: string, query: string, limit: number): Promise<{ hits: Extract<ProjectSearchHit, { type: 'commit' }>[]; more: boolean }> {
        const { commits, more } = await this.historyOf(cwd);
        const match = titleMatcher(query);
        const start = query.trim().toLowerCase();
        const named = HASH.test(start);
        const found = commits.flatMap((commit) => {
            const text = match(commit.subject) ?? (named && commit.hash.startsWith(start) ? unmarked(commit.subject) : null);

            return text === null ? [] : [{ commit, text }];
        });
        const shown = found.slice(0, limit);
        // The register only adds a name, so a commit is found without it.
        const chats =
            shown.length === 0
                ? new Map<string, string[]>()
                : await this.deps
                      .chatsOf(
                          cwd,
                          shown.map(({ commit }) => commit.hash)
                      )
                      .catch(() => new Map<string, string[]>());

        return {
            hits: shown.map(({ commit, text }) => ({
                type: 'commit',
                cwd,
                hash: commit.hash,
                shortHash: commit.shortHash,
                chats: chats.get(commit.hash) ?? [],
                ...text,
                at: commit.at
            })),
            more: more || found.length > limit
        };
    }

    private async historyOf(cwd: string): Promise<{ commits: Commit[]; more: boolean }> {
        const [head, branches] = await Promise.all([
            readGit(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], cwd),
            readGit(['for-each-ref', '--format=%(objectname)', 'refs/heads'], cwd)
        ]);

        if (branches === null) {
            throw new GitError('git-failed', 'Could not read the branches.');
        }

        const refs = `${head ?? ''}\n${branches}`;
        const known = this.histories.get(cwd);

        if (known?.refs === refs) {
            return await known.commits;
        }

        const entry: History = { refs, commits: readHistory(cwd, [...(head === null ? [] : ['HEAD']), ...(branches === '' ? [] : ['--branches'])]) };

        this.histories.set(cwd, entry);

        try {
            return await entry.commits;
        } catch (e) {
            if (this.histories.get(cwd) === entry) {
                this.histories.delete(cwd);
            }

            throw e;
        }
    }
}

/* Newest first; a repository without a commit has none to walk. */
async function readHistory(cwd: string, from: readonly string[]): Promise<{ commits: Commit[]; more: boolean }> {
    if (from.length === 0) {
        return { commits: [], more: false };
    }

    const format = ['%H', '%h', '%ct', '%s'].join(FIELD);
    const output = await readGit(['log', '-z', `--format=${format}`, `--max-count=${SEARCHED_COMMITS + 1}`, ...from, '--'], cwd);

    if (output === null) {
        throw new GitError('git-failed', 'Could not read the commits.');
    }

    const commits = output
        .split('\0')
        .filter((record) => record !== '')
        .map((record): Commit => {
            // A subject may hold the character that separates the fields, so it comes last.
            const [hash = '', shortHash = '', at = '', ...subject] = record.split(FIELD);

            return { hash, shortHash, at: (Number.parseInt(at, 10) || 0) * 1000, subject: subject.join(FIELD) };
        });

    return { commits: commits.slice(0, SEARCHED_COMMITS), more: commits.length > SEARCHED_COMMITS };
}
