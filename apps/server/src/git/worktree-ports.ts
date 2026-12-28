import { CodedError } from '@adecore/agents';
import { Serializer } from '@adecore/utils/async';
import { fileExists } from '@adecore/utils/fs';
import {
    DEFAULT_WORKTREE_PORTS,
    WorktreePortSettingsSchema,
    type WorktreePortResult,
    type WorktreePortSettings,
    type WorktreePortTaken
} from '@ruimte/contracts';
import { z } from 'zod';
import { JsonFileStore } from '../json-file-store.ts';

export const FIRST_WORKTREE_PORT = 4310;

const LAST_PORT = 65_535;

const FileSchema = z.object({
    projects: z.record(z.string(), WorktreePortSettingsSchema),
    // By the path of the worktree, or of the folder of a worktree set.
    worktrees: z.record(z.string(), z.number().int())
});

export interface WorktreePortsOptions {
    path?: string;
    /* The ports Ruimte itself listens on. */
    denied(): readonly number[];
    /* The ports the launches of a project name, and those of every launch that runs. */
    launchPorts(projectId: string): Promise<{ port: number; name: string }[]>;
    /* Whether anything on this machine answers on the port. */
    answers(port: number): Promise<boolean>;
    exists?(path: string): Promise<boolean>;
}

/* What a launch that runs in a worktree gets: the port, under the name of the variable it reads. */
export interface WorktreePort {
    port: number;
    variable: string;
}

/*
 * A port for each worktree, so the same dev server runs in several of them at once. It lies under `$RUIMTE_HOME` and is
 * free again once the worktree is gone. A free port is one nothing answers on now, so a program that starts later may
 * still take it.
 */
export class WorktreePorts {
    private readonly options: WorktreePortsOptions;
    private readonly store: JsonFileStore<z.infer<typeof FileSchema>>;
    private readonly file: z.infer<typeof FileSchema>;
    private readonly picks = new Serializer();

    constructor(options: WorktreePortsOptions) {
        this.options = options;
        this.store = new JsonFileStore(options.path, FileSchema, 'worktrees get new ports');
        this.file = this.store.read() ?? { projects: {}, worktrees: {} };
    }

    settingsOf(projectId: string): WorktreePortSettings {
        return this.file.projects[projectId] ?? DEFAULT_WORKTREE_PORTS;
    }

    save(projectId: string, settings: WorktreePortSettings): void {
        this.file.projects[projectId] = settings;
        this.store.write(this.file);
    }

    /* The port a worktree has already, without choosing one. */
    known(path: string): number | undefined {
        return this.file.worktrees[path];
    }

    describeAll<T extends { path: string }>(worktrees: readonly T[]): Array<T & { port?: number }> {
        return worktrees.map((worktree) => {
            const port = this.known(worktree.path);

            return port === undefined ? worktree : { ...worktree, port };
        });
    }

    /* What a new worktree would get: the port asked for, or else the next free one, with who has the one asked for. */
    offer(projectId: string, wanted?: number): Promise<WorktreePortResult> {
        return this.picks.run(async () => {
            const settings = this.settingsOf(projectId);
            const taken = wanted === undefined ? null : await this.holderOf(projectId, wanted);

            if (wanted !== undefined && taken === null) {
                return { ...settings, port: wanted };
            }

            return { ...settings, port: await this.nextFree(projectId), ...(taken === null ? {} : { taken }) };
        });
    }

    async requireFree(projectId: string, port: number): Promise<void> {
        const { taken } = await this.offer(projectId, port);

        if (taken !== undefined) {
            throw new CodedError('port-taken', `Port ${port} is in use; choose another for this worktree.`);
        }
    }

    /* The port of a worktree, chosen now when it has none; null when the project gives its worktrees none. */
    portFor(projectId: string, path: string, wanted?: number): Promise<WorktreePort | null> {
        return this.picks.run(async () => {
            const { on, variable } = this.settingsOf(projectId);

            if (!on) {
                return null;
            }

            const known = this.known(path);

            if (known !== undefined) {
                return { port: known, variable };
            }

            const free = wanted !== undefined && (await this.holderOf(projectId, wanted)) === null;
            const port = free ? wanted : await this.nextFree(projectId);
            this.file.worktrees[path] = port;
            this.store.write(this.file);

            return { port, variable };
        });
    }

    forget(path: string): void {
        if (this.known(path) !== undefined) {
            delete this.file.worktrees[path];
            this.store.write(this.file);
        }
    }

    private async nextFree(projectId: string): Promise<number> {
        await this.forgetGone();
        const named = new Set([...this.options.denied(), ...Object.values(this.file.worktrees)]);

        for (const { port } of await this.options.launchPorts(projectId)) {
            named.add(port);
        }

        for (let port = FIRST_WORKTREE_PORT; port <= LAST_PORT; port++) {
            if (!named.has(port) && !(await this.options.answers(port))) {
                return port;
            }
        }

        throw new CodedError('no-free-port', 'This machine has no free port left for a worktree.');
    }

    private async holderOf(projectId: string, port: number): Promise<WorktreePortTaken | null> {
        await this.forgetGone();

        if (this.options.denied().includes(port)) {
            return { by: 'ruimte' };
        }

        const launch = (await this.options.launchPorts(projectId)).find((candidate) => candidate.port === port);

        if (launch !== undefined) {
            return { by: 'launch', name: launch.name };
        }

        if (Object.values(this.file.worktrees).includes(port)) {
            return { by: 'worktree' };
        }

        return (await this.options.answers(port)) ? { by: 'other' } : null;
    }

    /* A worktree a person removed with git itself tells nobody, so its port comes free at the next choice. */
    private async forgetGone(): Promise<void> {
        const exists = this.options.exists ?? fileExists;

        for (const path of Object.keys(this.file.worktrees)) {
            if (!(await exists(path))) {
                this.forget(path);
            }
        }
    }
}
