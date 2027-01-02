import { z } from 'zod';
import { JsonFileStore } from '../json-file-store.ts';
import type { WorktreeTaskChoices } from './store.ts';

/* By project, the task a person chose and when they chose it. */
export const WorktreeChoicesSchema = z.record(z.string(), z.object({ launchId: z.string().min(1), chosenAt: z.number() }));
type WorktreeChoices = z.infer<typeof WorktreeChoicesSchema>;

/* The choices of one kind of worktree task and, beside them in the same file, what its store keeps of the runs. */
export abstract class WorktreeChoiceStore<T extends { choices: WorktreeChoices }> implements WorktreeTaskChoices {
    protected readonly file: T;
    private readonly store: JsonFileStore<T>;
    private readonly now: () => number;

    protected constructor(options: { path: string; now?: () => number }, schema: z.ZodType<T>, empty: T, unreadable: string) {
        this.store = new JsonFileStore(options.path, schema, unreadable);
        this.now = options.now ?? Date.now;
        this.file = this.store.read() ?? empty;
    }

    choiceOf(projectId: string): WorktreeChoices[string] | null {
        return this.file.choices[projectId] ?? null;
    }

    async choose(projectId: string, launchId: string | null): Promise<void> {
        if (launchId === null) {
            delete this.file.choices[projectId];
        } else {
            this.file.choices[projectId] = { launchId, chosenAt: this.now() };
        }

        this.save();
    }

    protected save(): void {
        this.store.write(this.file);
    }
}
