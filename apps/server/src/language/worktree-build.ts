import { z } from 'zod';
import { JsonFileStore } from '../json-file-store.ts';

/* What a language server says about a kind it keeps from building code in a worktree, which an agent reads as the `message` of that server. */
export const BUILD_HELD_MESSAGE = 'Build scripts and macros are off in this worktree';

const ChoicesSchema = z.object({
    on: z.array(z.unknown()).transform((mains) => mains.filter((main) => typeof main === 'string'))
});

/*
 * The repositories, by main checkout, whose servers may build code in the worktrees of agents. It is the
 * machine's and never a project's: a project file is one an agent with a shell can rewrite, and the point
 * is that a person allows what such an agent just wrote.
 */
export class WorktreeBuildChoices {
    private readonly file: JsonFileStore<z.output<typeof ChoicesSchema>>;
    private readonly repositories: Set<string>;

    constructor(options: { path: string }) {
        this.file = new JsonFileStore(options.path, ChoicesSchema, 'build code stays off in the worktrees of agents');
        this.repositories = new Set(this.file.read()?.on);
    }

    isOn(main: string): boolean {
        return this.repositories.has(main);
    }

    async set(main: string, on: boolean): Promise<void> {
        if (on) {
            this.repositories.add(main);
        } else {
            this.repositories.delete(main);
        }

        this.file.write({ on: [...this.repositories].sort() });
    }
}
