import type { GitCommit, GitFileStatus, GitStatus } from '@ruimte/extension/client';
import { refusal, type TestProjectAnswers } from '@ruimte/extension/testing';

export function commitOf(hash: string, subject: string, refs: string[] = []): GitCommit {
    return { hash: hash.padEnd(40, '0'), shortHash: hash, subject, author: 'Robin', at: 0, refs };
}

export function changed(path: string, state: GitFileStatus['state'] = 'staged'): GitFileStatus {
    return { path, state, status: 'M', added: 1, deleted: 0, binary: false };
}

export interface FakeRepository {
    root: string;
    branch: string | null;
    commits: GitCommit[];
    branches: string[];
    files: GitFileStatus[];

    /** What the hook says that refuses a commit. */
    hook: string | null;

    messages: string[];
}

export function repositoryAt(root: string, options: Partial<FakeRepository> = {}): FakeRepository {
    return { root, branch: 'main', commits: [], branches: ['main'], files: [], hook: null, messages: [], ...options };
}

/** Git as Slipway sees it: the repository each folder of the project is in. A folder that is not named is in none. */
export function gitAnswers(folders: Record<string, FakeRepository>): TestProjectAnswers {
    const at = (options?: { repository?: string }): FakeRepository => {
        const repository = folders[options?.repository ?? '.'];

        if (repository === undefined) {
            throw refusal('refused', 'This folder is in no repository');
        }

        return repository;
    };

    return {
        'git.status': (options): GitStatus => {
            const repository = folders[options?.repository ?? '.'];

            return {
                repository: repository !== undefined,
                root: repository?.root ?? null,
                branch: repository?.branch ?? null,
                upstream: repository === undefined ? null : `origin/${repository.branch}`,
                ahead: 0,
                behind: 0,
                files: repository?.files ?? [],
                truncated: false
            };
        },
        'git.log': (options) => at(options).commits,
        'git.refs': (options) =>
            at(options).branches.map((name) => ({ name, kind: 'local', current: false, default: name === 'main', commit: null, at: 0, inWorktree: false })),
        'git.compare': (from, to, options) => {
            const { commits } = at(options);
            const start = commits.findIndex((commit) => commit.refs.includes(from));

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
        'git.stage': (paths, options) => {
            const repository = at(options);
            repository.files = [...repository.files.filter((file) => !paths.includes(file.path)), ...paths.map((path) => changed(path))];
        },
        'git.commit': (message, options) => {
            const repository = at(options);

            if (repository.hook !== null) {
                throw refusal('refused', repository.hook);
            }

            const commit = commitOf('ccccccc', message);
            repository.files = repository.files.filter((file) => file.state !== 'staged');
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
