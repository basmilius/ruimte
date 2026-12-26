import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Serializer } from '@adecore/utils/async';
import { writeAtomic } from '@adecore/utils/fs';
import { z } from 'zod';
import { readRecords } from './record-file.ts';

const RecordSchema = z.object({
    branch: z.string().min(1),
    from: z.object({ branch: z.string().optional(), commit: z.string().min(1) }),
    projectId: z.string().optional(),
    nodeId: z.string().optional(),
    madeBy: z.enum(['verb', 'client', 'fork']),
    // False when the worktree checked out a branch that was already there; that branch is not the daemon's to delete.
    branchMade: z.boolean().default(true),
    madeAt: z.number()
});

export type WorktreeRecord = z.infer<typeof RecordSchema>;

const FILE_NAME = 'worktrees.json';

/*
 * What the daemon wrote down about the worktrees it made in one repository, keyed by the path git
 * reports: where each one was made from and for which node. Git stays the truth about which
 * worktrees exist; this only adds what git cannot say. It lives under `$RUIMTE_HOME` and not in
 * `project.json` for the lineage's reasons: an agent with a shell can rewrite the project file, and a
 * client save strips a field it does not know.
 */
export class WorktreeRegister {
    readonly file: string;
    private readonly dir: string;
    private readonly writes = new Serializer();

    constructor(dir: string) {
        this.dir = dir;
        this.file = join(dir, FILE_NAME);
    }

    /* Every record that still parses; one a newer or broken write left behind is skipped, not fatal. */
    async read(): Promise<Map<string, WorktreeRecord>> {
        return await readRecords(this.file, 'worktrees', RecordSchema);
    }

    async put(path: string, record: WorktreeRecord): Promise<void> {
        await this.update((records) => {
            records.set(path, record);
        });
    }

    async delete(path: string): Promise<void> {
        await this.update((records) => {
            records.delete(path);
        });
    }

    async update(change: (records: Map<string, WorktreeRecord>) => void): Promise<void> {
        await this.writes.run(async () => {
            const records = await this.read();
            const before = JSON.stringify([...records]);
            change(records);
            if (JSON.stringify([...records]) === before) {
                return;
            }
            await mkdir(this.dir, { recursive: true, mode: 0o700 });
            await writeAtomic(this.file, `${JSON.stringify({ version: 1, worktrees: Object.fromEntries(records) }, null, 2)}\n`);
        });
    }
}
