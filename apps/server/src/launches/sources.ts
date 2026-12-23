import { launchCwdOf, sourcedLaunchId, type LaunchSourceFailure, type LaunchSourceRef, type Translations } from '@ruimte/contracts';
import { errorText } from '../error-text.ts';
import { quote } from '../providers/launch.ts';
import { realTimers, type Timers } from '../timers.ts';

// A source that says it changed is read this much later, so one that says so all the time costs two asks a second.
const TOLD_DELAY_MS = 500;

/* A project as a launch source is asked about it. */
interface SourceProject {
    id: string;
    name: string;
    folder: string;
}

interface DescribedLaunch {
    id: string;
    name: string;
    kind: 'service' | 'task';
    spawn: { command: string; args?: string[] | undefined; env?: Record<string, string> | undefined; cwd?: string | undefined };
    fingerprint: string;
    port?: number | undefined;
}

interface SourceListing {
    extension: string;
    source: string;
    title: string;
    titles?: Translations;
    watches: boolean;
    launches: DescribedLaunch[];
}

/* What the launch sources ask of the extensions: what each lists in a project and which failed, and to hear when that changes. */
export interface LaunchSourceHost {
    list(project: SourceProject): Promise<{ listings: SourceListing[]; failures: LaunchSourceFailure[] }>;
    watch(extension: string, source: string, project: SourceProject, watch: boolean): Promise<void>;
}

/* A launch a source lists, as the store resolves it: what would run, where, and what the source read to say so. */
export interface ListedLaunch {
    id: string;
    name: string;
    kind: 'service' | 'task';
    command: string;
    // Absolute. The start holds it to the project, as it does for a launch of a file.
    cwd: string;
    env: Record<string, string>;
    url: string | null;
    port: number | null;
    source: LaunchSourceRef;
    fingerprint: string;
}

interface Followed {
    project: SourceProject | null;
    launches: ListedLaunch[];
    failures: LaunchSourceFailure[];
    // The sources asked to tell when their list changes, as `<extension>\n<source>`, each with the ask, so one that fails late takes no newer one away.
    watching: Map<string, Promise<void>>;
    // The sources that refused that. The next read tries them again, unless the source itself asked for it, which would go round for good.
    refused: Set<string>;
    // The extensions that changed or started since the read under way began, whose part of it is old.
    changed: Set<string>;
    started: Set<string>;
    reading: Promise<void>;
    // A read that waits its turn, which a second ask for one joins.
    queued: Promise<void> | null;
    // Calls off the read a source asked for with word of a change.
    told: (() => void) | null;
}

interface LaunchSourcesOptions {
    host: LaunchSourceHost;
    projectOf(projectId: string): Promise<SourceProject | null>;
    /* What a project's sources list is no longer what it was. */
    changed(projectId: string): void;
    timers?: Timers;
}

function watchKey(extension: string, source: string): string {
    return `${extension}\n${source}`;
}

/* Whether an extension did not come up in time for a list, so none of its sources was asked. */
function missedBy(failures: readonly LaunchSourceFailure[], extension: string): boolean {
    return failures.some((failure) => failure.extension === extension && failure.source === undefined);
}

// A part a shell reads as one word as it stands, which a person then reads in the approval as the source wrote it.
const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;

function shellWord(part: string): string {
    return PLAIN_WORD.test(part) ? part : quote(part);
}

function listedOf(project: SourceProject, listing: SourceListing, described: DescribedLaunch): ListedLaunch {
    const { spawn } = described;
    const port = described.kind === 'service' ? (described.port ?? null) : null;

    return {
        id: sourcedLaunchId(listing.extension, listing.source, described.id),
        name: described.name,
        kind: described.kind,
        // As a terminal profile's program runs: the argument of the person's shell, each part one word.
        command: [spawn.command, ...(spawn.args ?? [])].map(shellWord).join(' '),
        cwd: launchCwdOf(project.folder, { cwd: spawn.cwd }),
        env: { ...spawn.env },
        url: port === null ? null : `http://localhost:${port}`,
        port,
        source: {
            extension: listing.extension,
            id: listing.source,
            title: listing.title,
            ...(listing.titles === undefined ? {} : { titles: listing.titles })
        },
        fingerprint: described.fingerprint
    };
}

/*
 * The launches the sources of extensions list, per project, for as long as a project's launches are loaded. A source only
 * describes: what it lists is kept here and started by the runner like any launch, after a person approved it. Nothing is
 * written to a project file, so a launch is gone once its source stops listing it.
 */
export class LaunchSources {
    private readonly followed = new Map<string, Followed>();
    private readonly options: LaunchSourcesOptions;

    constructor(options: LaunchSourcesOptions) {
        this.options = options;
    }

    /* Starts reading what the sources list in a project, once; `listed` has it after `settled`. */
    follow(projectId: string): void {
        if (this.followed.has(projectId)) {
            return;
        }

        const followed: Followed = {
            project: null,
            launches: [],
            failures: [],
            watching: new Map(),
            refused: new Set(),
            changed: new Set(),
            started: new Set(),
            reading: Promise.resolve(),
            queued: null,
            told: null
        };

        this.followed.set(projectId, followed);
        void this.refresh(projectId);
    }

    /* Settles once every read asked for so far is in. A project nobody follows has nothing to wait for. */
    settled(projectId: string): Promise<void> {
        return this.followed.get(projectId)?.reading ?? Promise.resolve();
    }

    listed(projectId: string): readonly ListedLaunch[] {
        return this.followed.get(projectId)?.launches ?? [];
    }

    /* The sources that failed the last time they were asked in a project. */
    failures(projectId: string): readonly LaunchSourceFailure[] {
        return this.followed.get(projectId)?.failures ?? [];
    }

    /* Asks the sources again. Never rejects: a source that fails lists nothing, and `failures` says why. */
    refresh(projectId: string): Promise<void> {
        const followed = this.followed.get(projectId);

        if (followed === undefined) {
            return Promise.resolve();
        }

        followed.refused.clear();

        return this.readNext(projectId, followed);
    }

    private readNext(projectId: string, followed: Followed): Promise<void> {
        if (followed.queued !== null) {
            return followed.queued;
        }

        const next = followed.reading.then(() => {
            followed.queued = null;

            return this.read(projectId, followed);
        });

        followed.queued = next;
        followed.reading = next;

        return next;
    }

    /* A source said its list changed. */
    told(projectId: string): void {
        const followed = this.followed.get(projectId);

        if (followed === undefined || followed.told !== null) {
            return;
        }

        followed.told = (this.options.timers ?? realTimers).set(() => {
            followed.told = null;
            void this.readNext(projectId, followed);
        }, TOLD_DELAY_MS);
    }

    /* An extension was turned on or off, changed or removed, or its process ended: its watches went with the process. */
    extensionChanged(extension: string): void {
        for (const [projectId, followed] of this.followed) {
            for (const key of [...followed.watching.keys()]) {
                if (key.startsWith(`${extension}\n`)) {
                    followed.watching.delete(key);
                }
            }

            followed.changed.add(extension);
            void this.refresh(projectId);
        }
    }

    /* The process of an extension runs. One that was too slow for a list before listed nothing there and is watched nowhere. */
    extensionStarted(extension: string): void {
        for (const [projectId, followed] of this.followed) {
            followed.started.add(extension);

            if (missedBy(followed.failures, extension)) {
                void this.refresh(projectId);
            }
        }
    }

    /* The project's launches were let go of, so its sources need not tell of changes any more. */
    release(projectId: string): void {
        const followed = this.followed.get(projectId);

        this.followed.delete(projectId);
        followed?.told?.();

        if (followed === undefined || followed.project === null) {
            return;
        }

        for (const key of followed.watching.keys()) {
            const [extension, source] = key.split('\n') as [string, string];

            void this.options.host.watch(extension, source, followed.project, false).catch(() => undefined);
        }
    }

    private watch(followed: Followed, project: SourceProject, { extension, source }: SourceListing, key: string): void {
        const asked = this.options.host.watch(extension, source, project, true);

        followed.watching.set(key, asked);
        void asked.catch(() => {
            if (followed.watching.get(key) === asked) {
                followed.watching.delete(key);
                followed.refused.add(key);
            }
        });
    }

    private async read(projectId: string, followed: Followed): Promise<void> {
        let listings: SourceListing[] = [];
        let failures: LaunchSourceFailure[] = [];

        followed.changed.clear();
        followed.started.clear();

        try {
            followed.project = await this.options.projectOf(projectId);

            if (followed.project !== null) {
                ({ listings, failures } = await this.options.host.list(followed.project));
            }
        } catch (e) {
            console.warn(`Reading the launch sources of ${projectId} failed: ${errorText(e)}`);
        }

        const { project } = followed;

        if (this.followed.get(projectId) !== followed || project === null) {
            return;
        }

        const launches = listings.flatMap((listing) => listing.launches.map((described) => listedOf(project, listing, described)));
        const changed = JSON.stringify([launches, failures]) !== JSON.stringify([followed.launches, followed.failures]);

        followed.launches = launches;
        followed.failures = failures;

        for (const listing of listings) {
            const key = watchKey(listing.extension, listing.source);

            // The process that listed this is gone, and the read its end asked for watches the one after it.
            if (listing.watches && !followed.changed.has(listing.extension) && !followed.watching.has(key) && !followed.refused.has(key)) {
                this.watch(followed, project, listing, key);
            }
        }

        if ([...followed.started].some((extension) => missedBy(failures, extension))) {
            void this.refresh(projectId);
        }

        if (changed) {
            this.options.changed(projectId);
        }
    }
}
