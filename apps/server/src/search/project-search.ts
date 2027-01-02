import { CodedError } from '@adecore/agents';
import type { ProjectSearchHit, ProjectSearchKind, ProjectSearchPayload, ProjectSearchResult } from '@ruimte/contracts';
import type { Timers } from '../timers.ts';

export class ProjectSearchError extends CodedError<'not-open'> {}

const DEFAULT_LIMIT = 200;
/* How long what was read for a search is kept after the last one, so typing on reads nothing again and an idle machine holds nothing. */
const KEEP_MS = 10 * 60_000;

export interface SourceSearch {
    projectId: string;
    query: string;
    /* A source may find more than this; what is over it only says that there was more. */
    limit: number;
    /* Whether nobody waits for the answer any more; a source looks before every step that takes time. */
    stopped(): boolean;
}

export interface SourceFound {
    hits: ProjectSearchHit[];
    /* Set when the source itself left something out. */
    truncated?: boolean;
    failed?: ProjectSearchResult['failed'];
}

/* One kind of thing a project holds. Every source runs on its own, so a slow one holds up no other. */
export interface SearchSource {
    find(search: SourceSearch): Promise<SourceFound> | SourceFound;
    /* Lets go of what it kept for the next search. */
    release?(): void;
}

export interface ProjectSearchDeps {
    holds(clientId: string, projectId: string): Promise<boolean>;
    sources: Record<ProjectSearchKind, SearchSource>;
    timers: Timers;
}

/* Searches one kind of a project's work at a time, for a client that has the project open. */
export class ProjectSearch {
    private readonly deps: ProjectSearchDeps;
    /* Every window counts its own search ids, so an id means something only next to its client. */
    private readonly running = new Map<string, Set<{ stopped: boolean }>>();
    private cancelRelease: (() => void) | null = null;

    constructor(deps: ProjectSearchDeps) {
        this.deps = deps;
    }

    async search({ projectId, query, kind, searchId, limit = DEFAULT_LIMIT }: ProjectSearchPayload, clientId: string): Promise<ProjectSearchResult> {
        const key = `${clientId}:${searchId}`;
        const run = { stopped: false };
        const beside = this.running.get(key) ?? new Set();

        this.running.set(key, beside.add(run));

        try {
            if (!(await this.deps.holds(clientId, projectId))) {
                throw new ProjectSearchError('not-open', 'Open this project before searching it');
            }

            const found = await this.deps.sources[kind].find({ projectId, query, limit, stopped: () => run.stopped });
            const hits = found.hits.sort((left, right) => right.at - left.at);

            return {
                hits: hits.slice(0, limit),
                truncated: found.truncated === true || hits.length > limit,
                failed: found.failed ?? [],
                cancelled: run.stopped
            };
        } finally {
            beside.delete(run);

            if (beside.size === 0) {
                this.running.delete(key);
            }

            this.releaseLater();
        }
    }

    /* Stops every kind of this search; one that is not running is nothing to stop. */
    cancel(searchId: string, clientId: string): void {
        for (const run of this.running.get(`${clientId}:${searchId}`) ?? []) {
            run.stopped = true;
        }
    }

    stop(): void {
        this.cancelRelease?.();
        this.cancelRelease = null;
    }

    private releaseLater(): void {
        this.stop();
        this.cancelRelease = this.deps.timers.set(() => {
            this.cancelRelease = null;

            for (const source of Object.values(this.deps.sources)) {
                source.release?.();
            }
        }, KEEP_MS);
    }
}
