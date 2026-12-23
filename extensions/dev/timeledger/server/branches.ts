import { inProject } from '@ruimte/extension/server';

interface Branches {
    readonly own: string | null;
    readonly worktrees: ReadonlyMap<string, string>;
}

/** The branch of each project folder, and of the agents that work in a worktree beside it. */
export class ProjectBranches {
    readonly #known = new Map<string, Branches>();

    of(project: string, node: string): string | null {
        const branches = this.#known.get(project);

        return branches?.worktrees.get(node) ?? branches?.own ?? null;
    }

    /** Asks git again. What it cannot answer stays as it was. `settle` runs right before the answer takes effect. */
    async refresh(project: string, settle: () => void): Promise<void> {
        const { git, worktrees } = inProject({ id: project });
        const [status, listed] = await Promise.all([git.status(), worktrees.list()]);
        const before = this.#known.get(project);
        const inWorktrees = listed.ok ? listed.value.worktrees.flatMap(({ branch, nodes }) => nodes.map((node): [string, string] => [node.id, branch])) : null;

        settle();

        this.#known.set(project, {
            own: status.ok ? status.value.branch : (before?.own ?? null),
            worktrees: inWorktrees === null ? (before?.worktrees ?? new Map()) : new Map(inWorktrees)
        });
    }
}
