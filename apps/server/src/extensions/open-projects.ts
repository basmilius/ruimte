import { errorText } from '../error-text.ts';
import type { ExtensionProject } from './extension-host.ts';

interface OpenProjectsDeps {
    describe(projectId: string): Promise<ExtensionProject>;
    opened(project: ExtensionProject): void;
    closed(projectId: string): void;
}

/* The projects a client has open, so extensions hear of each opening and each close once. */
export class OpenProjects {
    private readonly deps: OpenProjectsDeps;
    // By project, a mark of its own per opening, since one can close and open again while the first is still looked up.
    private readonly openings = new Map<string, symbol>();

    constructor(deps: OpenProjectsDeps) {
        this.deps = deps;
    }

    ids(): Iterable<string> {
        return this.openings.keys();
    }

    has(projectId: string): boolean {
        return this.openings.has(projectId);
    }

    open(projectId: string): void {
        if (this.openings.has(projectId)) {
            return;
        }

        const opening = Symbol(projectId);

        this.openings.set(projectId, opening);
        void this.look(projectId, opening).then((project) => {
            if (project !== null) {
                this.deps.opened(project);
            }
        });
    }

    close(projectId: string): void {
        if (this.openings.delete(projectId)) {
            this.deps.closed(projectId);
        }
    }

    /* Those open now. One that cannot be read is left out, so the others are still told. */
    async list(): Promise<ExtensionProject[]> {
        const looked = await Promise.all(
            [...this.openings].map(([projectId, opening]) => this.look(projectId, opening).then((project) => ({ project, opening })))
        );

        // The slowest of them held the rest up, so one may have closed since its own answer.
        return looked.flatMap(({ project, opening }) => (project !== null && this.openings.get(project.id) === opening ? [project] : []));
    }

    /* Null for an opening that closed while it was looked up, or that cannot be read. */
    private async look(projectId: string, opening: symbol): Promise<ExtensionProject | null> {
        try {
            const project = await this.deps.describe(projectId);

            return this.openings.get(projectId) === opening ? project : null;
        } catch (e) {
            if (this.openings.get(projectId) === opening) {
                console.warn(`No extension heard that ${projectId} opened: ${errorText(e)}`);
            }

            return null;
        }
    }
}
