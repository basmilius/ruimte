import { openingStepMetric, workspaceLoadMetric, type OpeningStep, type PageMetric } from './metrics';
import { recordPageMetric } from './report';

/*
 * `workspace.load`: from the moment a window starts opening a project (`enterWorkspace`, a cold start's included) to
 * the first frame the workspace drew. A workspace that shows without an open of its own, such as a rename, measures
 * nothing, and of two opens in a row only the last one counts, since it is the one that drew. `workspace.step` says
 * where that time went, and the time before it, in which the window let go of the last project.
 */
interface WorkspaceLoadClock {
    now(): number;
    nextFrame(run: () => void): void;
}

const SYSTEM_CLOCK: WorkspaceLoadClock = {
    now: () => performance.now(),
    nextFrame: (run) => requestAnimationFrame(() => run())
};

let openedAt: number | null = null;
let answeredAt: number | null = null;
let clock: WorkspaceLoadClock = SYSTEM_CLOCK;
let record: (metric: PageMetric) => void = recordPageMetric;

export function workspaceOpening(): void {
    openedAt = clock.now();
    answeredAt = null;
}

/* The machine sent the project and the window is about to draw it. */
export function workspaceAnswered(): void {
    if (openedAt === null) {
        return;
    }

    answeredAt = clock.now();
    record(openingStepMetric('answer', answeredAt - openedAt));
}

/* Measures one step before the open, whether it went through or not. */
export async function openingStep<T>(step: OpeningStep, run: () => Promise<T>): Promise<T> {
    const startedAt = clock.now();

    try {
        return await run();
    } finally {
        record(openingStepMetric(step, clock.now() - startedAt));
    }
}

/* Called once the workspace mounted; the measurement ends at the frame after it, when it is on screen. */
export function workspaceShown(): void {
    const started = openedAt;
    if (started === null) {
        return;
    }
    const answered = answeredAt;
    openedAt = null;
    answeredAt = null;
    clock.nextFrame(() => {
        const drawnAt = clock.now();

        if (answered !== null) {
            record(openingStepMetric('draw', drawnAt - answered));
        }

        record(workspaceLoadMetric(drawnAt - started));
    });
}

/* For a test: where the measurement goes and what it reads the time from; the returned function puts both back. */
export function measureWorkspaceLoadWith(next: { record: (metric: PageMetric) => void; clock: WorkspaceLoadClock }): () => void {
    record = next.record;
    clock = next.clock;
    return () => {
        record = recordPageMetric;
        clock = SYSTEM_CLOCK;
        openedAt = null;
        answeredAt = null;
    };
}
