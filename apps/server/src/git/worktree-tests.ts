import { existsSync } from 'node:fs';
import type { Worktree, WorktreeSize, WorktreeTests } from '@ruimte/contracts';
import { z } from 'zod';
import { errorText } from '../error-text.ts';
import { JsonFileStore } from '../json-file-store.ts';
import type { CheckpointService } from './checkpoints.ts';
import { sizeBetween } from './diff.ts';
import { READ_ONLY_GIT, git } from './run.ts';
import { mergeBaseWith } from './status.ts';

const LaunchSchema = z.object({ projectId: z.string().min(1), launchId: z.string().min(1), name: z.string() });

const RecordSchema = z.object({
    // The last run that ended with an exit code, and the files it ran on.
    result: LaunchSchema.extend({ exitCode: z.number().int(), endedAt: z.number(), commit: z.string().min(1), tree: z.string().min(1) }).optional(),
    // The launch that did not run because a person has to approve it first.
    held: LaunchSchema.optional()
});

const FileSchema = z.object({ worktrees: z.record(z.string(), RecordSchema) });

type WorktreeRecord = z.infer<typeof RecordSchema>;

/* The launch that runs after a chat in a worktree settles, by the name it had then. */
export type TestLaunch = z.infer<typeof LaunchSchema>;

/* The files of a worktree at one moment: the commit it was on, and a tree with its uncommitted and untracked files. */
export interface WorktreeFiles {
    commit: string;
    tree: string;
}

/* What git says about a worktree, apart from the rest so a test needs no repository. */
export interface WorktreeFilesReader {
    /* `clean` says git counts no change, so the tree is the one of HEAD and nothing has to be added up. Null when git cannot say. */
    read(path: string, clean?: boolean): Promise<WorktreeFiles | null>;
    /* Commits on HEAD that `commit` lacks. */
    commitsSince(path: string, commit: string): Promise<number>;
    /* Whether a submodule holds loose changes, which no tree of the worktree shows. */
    looseSubmodules(path: string): Promise<boolean>;
    /* What `tree` changed since the worktree left `base`; null when there is no base to hold it against. */
    size(path: string, base: string | undefined, tree: string): Promise<WorktreeSize | null>;
}

export function gitWorktreeFiles(checkpoints: Pick<CheckpointService, 'take' | 'head'>): WorktreeFilesReader {
    return {
        read: async (path, clean = false) => {
            const [commit, tree] = await Promise.all([
                checkpoints.head(path),
                clean ? git(['rev-parse', 'HEAD^{tree}'], path).then((printed) => printed?.trim() || null) : checkpoints.take(path)
            ]);

            return commit === null || tree === null ? null : { commit, tree };
        },
        commitsSince: async (path, commit) => Number.parseInt((await git(['rev-list', '--count', 'HEAD', `^${commit}`], path)) ?? '0', 10),
        looseSubmodules: async (path) => {
            const status = await git(['status', '--porcelain=v2', '-z', '-uno', '--ignore-submodules=none'], path, READ_ONLY_GIT);

            return status === null || status.split('\0').some((line) => /^[12] \S\S S.(?:M.|.U) /.test(line));
        },
        size: async (path, base, tree) => {
            const from = await mergeBaseWith(path, base);

            return from === null ? null : await sizeBetween(path, from, tree);
        }
    };
}

export interface WorktreeTestsOptions {
    path: string;
    files: WorktreeFilesReader;
    /* Whether a run of this launch is still owed to the worktree, or its line would say it waits forever. */
    owed(path: string, launchId: string): boolean;
    /* Whether the launch is still the project's choice and still waits on a person's approval. */
    unapproved(launch: TestLaunch, path: string): Promise<boolean>;
    now(): number;
}

/* A worktree as its list answers it, as far as its tests and its size need one. */
type ListedWorktree = Pick<Worktree, 'path' | 'from' | 'madeAt' | 'missing' | 'work'>;

/*
 * How the launch a person chose to run after a worktree chat went, per worktree. Under `$RUIMTE_HOME` and never in a
 * project file, which an agent with a shell can rewrite. A run going on or waiting for its turn is only in memory: the
 * first ends with the daemon, and the outbox tells the second again after a restart. Nothing here wakes a chat.
 */
export class WorktreeTestStore {
    private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;
    private readonly records: Map<string, WorktreeRecord>;
    private readonly pending = new Map<string, { state: 'running' | 'waiting'; launch: TestLaunch }>();
    private readonly listeners = new Set<(path: string) => void>();
    private readonly options: WorktreeTestsOptions;

    constructor(options: WorktreeTestsOptions) {
        this.options = options;
        this.store = new JsonFileStore(options.path, FileSchema, 'every worktree reads as not tested until its next run');
        this.records = new Map(Object.entries(this.store.read()?.worktrees ?? {}));
    }

    /* Hears the path of a worktree whose tests read differently from before. */
    onChange(listener: (path: string) => void): void {
        this.listeners.add(listener);
    }

    /* The files a run is about to test, read before it starts: what an agent changes meanwhile was not tested. */
    async filesOf(path: string): Promise<WorktreeFiles | null> {
        try {
            return await this.options.files.read(path);
        } catch (e) {
            console.warn(`Reading what a run in ${path} tests failed:`, errorText(e));

            return null;
        }
    }

    running(path: string, launch: TestLaunch): void {
        this.pending.set(path, { state: 'running', launch });
        this.letGo(path);
        this.changed(path);
    }

    waiting(path: string, launch: TestLaunch): void {
        this.pending.set(path, { state: 'waiting', launch });
        this.letGo(path);
        this.changed(path);
    }

    /* The launch did not run: a person has to approve it first. */
    held(path: string, launch: TestLaunch): void {
        this.pending.delete(path);
        this.write(path, { ...this.records.get(path), held: launch });
        this.changed(path);
    }

    /*
     * A run ended. One that was stopped, that ended with its project, or whose files git could not read says nothing
     * about the work, so the result before it stands.
     */
    ended(path: string, launch: TestLaunch, tested: WorktreeFiles | null, status: { exitCode: number | null; stopped: boolean }): void {
        // The worktree was removed while the launch ran.
        if (!this.pending.delete(path)) {
            return;
        }

        if (status.exitCode !== null && !status.stopped && tested !== null) {
            this.write(path, { result: { ...launch, ...tested, exitCode: status.exitCode, endedAt: this.options.now() } });
        }

        this.changed(path);
    }

    /* The run a worktree waited for does not come. */
    lapsed(path: string): void {
        if (this.pending.get(path)?.state === 'waiting') {
            this.pending.delete(path);
            this.changed(path);
        }
    }

    /* The worktree is gone, and one made at the same path later starts untested. */
    forget(path: string): void {
        this.pending.delete(path);

        if (this.records.delete(path)) {
            this.save();
        }
    }

    /* The launches of a project changed, which may be the approval a worktree waited for. */
    launchesChanged(projectId: string): void {
        for (const [path, record] of this.records) {
            if (record.held?.projectId === projectId) {
                this.changed(path);
            }
        }
    }

    /* The worktrees with their tests and how much each changed; one whose folder is gone has neither. */
    async describeAll<T extends ListedWorktree>(worktrees: readonly T[]): Promise<Array<T & { tests?: WorktreeTests; size?: WorktreeSize }>> {
        return await Promise.all(
            worktrees.map(async (worktree) => (worktree.missing === true ? worktree : { ...worktree, ...(await this.describe(worktree)) }))
        );
    }

    async describe(worktree: ListedWorktree): Promise<{ tests: WorktreeTests; size?: WorktreeSize }> {
        const { path, from, madeAt, work } = worktree;
        const record = this.records.get(path);

        // Removed and made again outside this daemon, so what is known is about other work.
        if (madeAt !== undefined && record?.result !== undefined && record.result.endedAt < madeAt) {
            this.forget(path);
        }

        const pending = await this.pendingOf(path);
        const result = this.records.get(path)?.result;
        const clean = work !== undefined && work.changed + work.untracked === 0;

        try {
            const files = await this.options.files.read(path, clean);
            const size = files === null ? null : await this.options.files.size(path, from?.branch ?? from?.commit, files.tree);

            return {
                tests: {
                    ...(pending === undefined ? {} : { pending }),
                    ...(result === undefined ? {} : { result: await this.resultNow(path, result, files, clean) })
                },
                ...(size === null ? {} : { size })
            };
        } catch (e) {
            console.warn(`Reading the files of the worktree ${path} failed:`, errorText(e));

            return {
                tests: {
                    ...(pending === undefined ? {} : { pending }),
                    ...(result === undefined ? {} : { result: { ...resultFields(result), changed: true } })
                }
            };
        }
    }

    private async resultNow(
        path: string,
        result: NonNullable<WorktreeRecord['result']>,
        files: WorktreeFiles | null,
        clean: boolean
    ): Promise<NonNullable<WorktreeTests['result']>> {
        const fields = resultFields(result);

        // Unread files may hold anything, so they never pass for the ones that were tested.
        if (files === null || files.tree !== result.tree || (!clean && (await this.options.files.looseSubmodules(path)))) {
            const commits = await this.options.files.commitsSince(path, result.commit);

            return { ...fields, changed: true, ...(commits > 0 ? { commitsSince: commits } : {}) };
        }

        // Loose work that was tested and then committed as it was: that commit holds what the run ran on.
        return { ...fields, commit: files.commit, changed: false };
    }

    private async pendingOf(path: string): Promise<WorktreeTests['pending']> {
        const pending = this.pending.get(path);

        if (pending !== undefined && (pending.state === 'running' || this.options.owed(path, pending.launch.launchId))) {
            return { state: pending.state, launchId: pending.launch.launchId, name: pending.launch.name };
        }

        const held = this.records.get(path)?.held;

        return held !== undefined && (await this.options.unapproved(held, path)) ? { state: 'approval', launchId: held.launchId, name: held.name } : undefined;
    }

    private letGo(path: string): void {
        const record = this.records.get(path);

        if (record?.held !== undefined) {
            this.write(path, record.result === undefined ? {} : { result: record.result });
        }
    }

    private write(path: string, record: WorktreeRecord): void {
        this.records.set(path, record);

        // Git or a person may have removed a worktree without this daemon.
        for (const known of [...this.records.keys()]) {
            if (known !== path && !existsSync(known)) {
                this.records.delete(known);
            }
        }

        this.save();
    }

    private save(): void {
        this.store.write({ worktrees: Object.fromEntries(this.records) });
    }

    private changed(path: string): void {
        for (const listener of this.listeners) {
            listener(path);
        }
    }
}

function resultFields({
    launchId,
    name,
    exitCode,
    endedAt,
    commit
}: NonNullable<WorktreeRecord['result']>): Omit<NonNullable<WorktreeTests['result']>, 'changed' | 'commitsSince'> {
    return { launchId, name, exitCode, endedAt, commit };
}
