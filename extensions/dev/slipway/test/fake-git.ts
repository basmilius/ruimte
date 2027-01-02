import type { GitCommit, GitFileStatus, GitStatus } from '@ruimte/extension/client';
import { refusal, type TestProjectAnswers } from '@ruimte/extension/testing';

/** A name that starts as a version is a tag, any other a branch. */
export function commitOf(hash: string, subject: string, refs: string[] = []): GitCommit {
    return {
        hash: hash.padEnd(40, '0'),
        shortHash: hash,
        subject,
        body: '',
        author: 'Robin',
        at: 0,
        refs: refs.map((name) => ({ name, kind: /^v\d/.test(name) ? 'tag' : 'local' }))
    };
}

export function changed(path: string, state: GitFileStatus['state'] = 'staged'): GitFileStatus {
    return { path, state, status: 'M', added: 1, deleted: 0, binary: false };
}

export interface FakeRepository {
    /** Where it starts, when that is not the folder that names it. */
    root: string | null;

    branch: string | null;
    commits: GitCommit[];
    branches: string[];
    files: GitFileStatus[];

    /** What the hook says that refuses a commit. */
    hook: string | null;

    messages: string[];
}

export function fakeRepository(options: Partial<FakeRepository> = {}): FakeRepository {
    return { root: null, branch: 'main', commits: [], branches: ['main'], files: [], hook: null, messages: [], ...options };
}

/** Git as Slipway sees it: the repositories of the project by the folder that names them. */
export function gitAnswers(folders: Record<string, FakeRepository>): TestProjectAnswers {
    const at = (options?: { repository?: string }): FakeRepository => {
        const repository = folders[options?.repository ?? '.'];

        if (repository === undefined) {
            throw refusal('refused', 'This folder is in no repository');
        }

        return repository;
    };

    return {
        'git.repositories': () => ({
            repositories: Object.entries(folders).map(([folder, { root, branch }]) => ({
                folder,
                name: folder === '.' ? 'shop' : folder,
                root: root ?? folder,
                branch
            })),
            truncated: false
        }),
        'git.status': (options): GitStatus => {
            const { root, branch, files } = at(options);

            return {
                repository: true,
                live: true,
                root: root ?? options?.repository ?? '.',
                branch,
                upstream: `origin/${branch}`,
                ahead: 0,
                behind: 0,
                files,
                truncated: false
            };
        },
        'git.log': (options) => ({ commits: at(options).commits, truncated: false }),
        'git.tags': (options) => ({
            tags: at(options).commits.flatMap(({ hash, refs }) =>
                refs.filter((ref) => ref.kind === 'tag').map(({ name }) => ({ name, commit: hash, message: null, at: 0 }))
            ),
            truncated: false
        }),
        'git.refs': (options) => ({
            refs: at(options).branches.map((name) => ({
                name,
                kind: 'local',
                current: false,
                default: name === 'main',
                commit: null,
                at: 0,
                inWorktree: false
            })),
            truncated: false
        }),
        'git.compare': (from, to, options) => {
            const { commits } = at(options);
            const start = commits.findIndex((commit) => commit.refs.some((ref) => ref.name === from));

            if (start === -1) {
                throw refusal('not-found', `Git knows no ${from}`);
            }

            return {
                from,
                to,
                base: from,
                files: [],
                truncated: false,
                onlyInFrom: { commits: [], truncated: false },
                onlyInTo: { commits: commits.slice(0, start), truncated: false }
            };
        },
        'git.commit': (message, options) => {
            const repository = at(options);

            if (repository.hook !== null) {
                throw refusal('refused', repository.hook);
            }

            const commit = commitOf('ccccccc', message);
            repository.files = repository.files.filter((file) => !(options?.paths ?? []).includes(file.path));
            repository.commits = [commit, ...repository.commits];
            repository.messages.push(message);

            return { hash: commit.hash };
        },
        'git.createBranch': (name, options) => {
            const repository = at(options);

            if (repository.branches.includes(name)) {
                throw refusal('exists', `${name} is already there`);
            }

            repository.branches.push(name);

            return { commit: options?.from ?? '' };
        }
    };
}

export const HISTORY = [
    commitOf('aaaaaa1', 'feat(search): find in files'),
    commitOf('aaaaaa2', 'fix: keep the caret after a save'),
    commitOf('aaaaaa3', 'chore: bump the lockfile'),
    commitOf('bbbbbb1', 'feat: the first one', ['main', 'v1.2.0'])
];
