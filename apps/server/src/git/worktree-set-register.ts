import { mkdir, readdir, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { KeyedSerializer } from '@adecore/utils/async';
import { writeAtomic } from '@adecore/utils/fs';
import { isWithin } from '@adecore/utils/path';
import { z } from 'zod';
import { toPosix } from '../disk/posix-path.ts';
import { folderKey } from './checkpoints.ts';
import { readRecords } from './record-file.ts';

const MemberSchema = z.object({
    // The main checkout of the member's repository, and its label in the git panel.
    main: z.string().min(1),
    label: z.string().min(1),
    // Where the worktree is, inside the set's folder or beside it.
    path: z.string().min(1)
});

const SetSchema = z.object({
    // The project folder the set branches, and the branch every member is on.
    folder: z.string().min(1),
    branch: z.string().min(1),
    projectId: z.string().optional(),
    nodeId: z.string().optional(),
    members: z.array(MemberSchema),
    // The repositories left out, by label: ones without a commit, or past the cap of the list.
    skipped: z.array(z.string()).default([]),
    madeAt: z.number()
});

export type WorktreeSetMember = z.infer<typeof MemberSchema>;
export type WorktreeSetRecord = z.infer<typeof SetSchema>;

/* The set whose folder holds `path`, or one of whose members does. */
function holdingIn(sets: ReadonlyMap<string, WorktreeSetRecord>, path: string): { path: string; record: WorktreeSetRecord } | null {
    for (const [setPath, record] of sets) {
        if (isWithin(setPath, path) || record.members.some((member) => isWithin(member.path, path))) {
            return { path: setPath, record };
        }
    }

    return null;
}

/*
 * The worktree sets the daemon made for each project folder, keyed by the folder an agent of the set starts in:
 * `$RUIMTE_HOME/worktrees/sets/<folder key>.json`. A file of its own, since a new field of a worktree's record would
 * be dropped by an older release. Each member is also an ordinary worktree in its repository's register.
 */
export class WorktreeSetRegister {
    private readonly dir: string;
    private readonly writes = new KeyedSerializer();
    // Every set, by file, for a question asked while a chat's CLI starts, which cannot wait on the disk.
    private readonly known = new Map<string, Map<string, WorktreeSetRecord>>();

    constructor(dir: string) {
        this.dir = dir;
    }

    private fileOf(folder: string): string {
        return join(this.dir, `${folderKey(folder)}.json`);
    }

    /* The sets of one project folder; a record a newer or broken write left is skipped. */
    async read(folder: string): Promise<Map<string, WorktreeSetRecord>> {
        return await this.readFile(this.fileOf(folder));
    }

    private async readFile(file: string): Promise<Map<string, WorktreeSetRecord>> {
        return await readRecords(file, 'sets', SetSchema);
    }

    /* Every file of the register, with the sets in it. */
    private async *stored(): AsyncGenerator<[string, Map<string, WorktreeSetRecord>]> {
        const names = await readdir(this.dir).catch(() => []);

        for (const name of names.filter((candidate) => candidate.endsWith('.json'))) {
            const file = join(this.dir, name);

            yield [file, await this.readFile(file)];
        }
    }

    /* Every set of every folder, for a question about a path whose project is not known. */
    private async all(): Promise<Map<string, WorktreeSetRecord>> {
        const all = new Map<string, WorktreeSetRecord>();

        for await (const [, sets] of this.stored()) {
            for (const [path, record] of sets) {
                all.set(path, record);
            }
        }

        return all;
    }

    /* Reads every set into memory, once at start; each write keeps it current after that. */
    async load(): Promise<void> {
        for await (const [file, sets] of this.stored()) {
            this.known.set(file, sets);
        }
    }

    /* `holding` from memory. */
    holdingKnown(path: string): { path: string; record: WorktreeSetRecord } | null {
        for (const sets of this.known.values()) {
            const found = holdingIn(sets, path);

            if (found !== null) {
                return found;
            }
        }

        return null;
    }

    async holding(path: string): Promise<{ path: string; record: WorktreeSetRecord } | null> {
        return holdingIn(await this.all(), path);
    }

    /*
     * The members inside the worktree at `path`, relative to it: what a status or a commit there leaves out, since they
     * are checkouts of their own sitting in the folder of the set's root member.
     */
    async nestedIn(path: string): Promise<string[]> {
        for (const record of (await this.all()).values()) {
            if (record.members.some((member) => member.path === path)) {
                return record.members
                    .filter((member) => member.path !== path && isWithin(path, member.path))
                    .map((member) => toPosix(relative(path, member.path)));
            }
        }

        return [];
    }

    async put(path: string, record: WorktreeSetRecord): Promise<void> {
        await this.update(record.folder, (sets) => {
            sets.set(path, record);
        });
    }

    async delete(folder: string, path: string): Promise<void> {
        await this.update(folder, (sets) => {
            sets.delete(path);
        });
    }

    private async update(folder: string, change: (sets: Map<string, WorktreeSetRecord>) => void): Promise<void> {
        const file = this.fileOf(folder);

        await this.writes.run(file, async () => {
            const sets = await this.readFile(file);
            change(sets);
            this.known.set(file, sets);

            if (sets.size === 0) {
                await rm(file, { force: true });

                return;
            }

            await mkdir(this.dir, { recursive: true, mode: 0o700 });
            await writeAtomic(file, `${JSON.stringify({ version: 1, sets: Object.fromEntries(sets) }, null, 2)}\n`);
        });
    }
}
