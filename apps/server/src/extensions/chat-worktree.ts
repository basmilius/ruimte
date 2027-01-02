import { join } from 'node:path';
import { extensionProjectPath } from '@ruimte/contracts';
import type * as Project from '../../../../packages/extension/project';
import type { AgentCall } from '../agent-calls/host.ts';
import { worktreeSource, type WorktreeSource } from '../agent-calls/worktree.ts';
import { repositoryFolder } from '../git/repos.ts';
import { gitPathRefusal } from './file-rules.ts';
import { pathFrom } from './project-git.ts';
import { ExtensionRefusal, refuse } from './refusal.ts';

/* How a chat starts in the worktree an extension asked for. */
export interface ChatWorktree {
    /* What the start takes: the folder of a worktree that was there, or the one to make. */
    start: { cwd?: string; worktree?: true; branch?: string; base?: string };
    /* The worktree the chat got, by what the start says it made. */
    got(made: { path: string; branch: string } | undefined): Promise<Project.StartedWorktree | null>;
}

/* The folder a repository of the project is named by, or undefined for the choice an agent's start makes. */
function repositoryPath(folder: string, repository: string | undefined): string | undefined {
    if (repository === undefined) {
        return undefined;
    }

    const path = extensionProjectPath(folder, repository);

    if (path === null) {
        throw new ExtensionRefusal('outside-project', `${repository} is outside the project folder`);
    }

    refuse(gitPathRefusal(pathFrom(folder, path)));

    return path;
}

/* The worktree that has the branch out already, or the folder of the set it is of; null when nothing has it. */
async function existingWorktree(call: AgentCall, source: WorktreeSource, branch: string): Promise<{ path: string; repo: string | undefined } | null> {
    const { checkouts } = call.host;

    if (source.kind === 'repo') {
        const path = await checkouts.worktreeOn(source.repo, branch);

        return path === null ? null : { path, repo: source.repo };
    }

    const repos = (await checkouts.repos(source.folder)).filter((repo) => repo.kind !== 'submodule');
    const found: { path: string; repo: string }[] = [];

    for (const { path: repo } of repos) {
        const path = await checkouts.worktreeOn(repo, branch);

        if (path !== null && !found.some((each) => each.path === path)) {
            found.push({ path, repo });
        }
    }

    const [first] = found;

    if (first === undefined) {
        return null;
    }

    const set = await checkouts.setOf(first.path);

    if (set !== null) {
        return { path: set.path, repo: undefined };
    }

    if (found.length > 1) {
        throw new ExtensionRefusal('refused', `${branch} has a worktree in more than one repository; name one with repository`);
    }

    return first;
}

/*
 * A branch that has a worktree is used as it is, whoever made it, as `worktrees.create` answers it. Any other is made by the start
 * itself, as for an agent, which takes it away again when the start fails.
 */
export async function chatWorktree(call: AgentCall, folder: string, { branch, base, repository }: Project.AgentWorktree): Promise<ChatWorktree> {
    const given = repositoryPath(folder, repository);
    const source = await worktreeSource(call, folder, given);

    if (source.kind === 'set' && base !== undefined) {
        throw new ExtensionRefusal('refused', 'base names a commit of one repository, and this project has more; name one with repository');
    }

    const existing = branch === undefined ? null : await existingWorktree(call, source, branch);
    const answer = async (path: string, name: string, repo: string | undefined, created: boolean): Promise<Project.StartedWorktree> => ({
        branch: name,
        ...(repo === undefined ? {} : { repository: await repositoryFolder(folder, repo) }),
        absolutePath: path,
        created
    });

    if (existing === null) {
        return {
            start: {
                ...(given === undefined ? {} : { cwd: given }),
                worktree: true,
                ...(branch === undefined ? {} : { branch }),
                ...(base === undefined ? {} : { base })
            },
            got: async (made) => (made === undefined ? null : answer(made.path, made.branch, source.kind === 'repo' ? source.repo : undefined, true))
        };
    }

    const { path, repo } = existing;

    // Git reads where such a one is from a file of the project, so an agent starts only in one Ruimte made.
    if (repo !== undefined && !(await call.host.checkouts.paths(folder)).includes(path)) {
        throw new ExtensionRefusal('refused', `The worktree of ${branch} was made outside Ruimte, so no chat starts in it`);
    }

    return {
        start: { cwd: source.kind === 'repo' ? join(path, source.inner) : path },
        got: () => answer(path, branch!, repo, false)
    };
}
