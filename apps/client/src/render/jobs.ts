import { RENDER_WAITING_MAX } from '@ruimte/contracts';
import { RenderError, type StageRequest } from '@/render-port/render-port';
import { containerPage, pageClock, RENDER_DEADLINE_MS, RENDER_PENDING, waitUntilReady, type ReadyClock } from './ready';
import type { StageSources } from './sources';

/*
 * The jobs of the render stage: what an export draws, mounted fresh from the file as it is saved, never taken from a node
 * on screen. Each job gets a container off screen in this window, which `RenderStage` draws into with every provider the
 * window has; once what it drew settled, the container is handed on and taken down again.
 */

export interface Job {
    readonly id: number;
    readonly request: StageRequest;
    readonly container: HTMLDivElement;
    readonly sources: StageSources;
}

let jobs: readonly Job[] = [];
let nextId = 1;
let stages = 0;
// The running render and those waiting behind it, and the turn the next one waits for.
let renders = 0;
let turn: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function setJobs(next: readonly Job[]): void {
    jobs = next;
    listeners.forEach((listener) => listener());
}

export function subscribeJobs(listener: () => void): () => void {
    listeners.add(listener);

    return () => listeners.delete(listener);
}

export function stagedJobs(): readonly Job[] {
    return jobs;
}

/* A stage hangs in the page from now until the returned function runs, so a render has somewhere to draw. */
export function hangStage(): () => void {
    stages += 1;

    return () => {
        stages -= 1;
    };
}

/*
 * A place out of view that keeps its width, which no click, key or screen reader reaches. What keeps it out of view sits
 * on a host around the container, never on the container itself: a snapshot copies the container as it stands, and a
 * copy that kept the stage's place far to the left would print as an empty page.
 */
function stageContainer(request: StageRequest): { host: HTMLDivElement; container: HTMLDivElement } {
    const host = document.createElement('div');
    const container = document.createElement('div');

    host.dataset.renderStage = '';
    host.inert = true;
    host.setAttribute('aria-hidden', 'true');
    // Contained, so an element of foreign HTML with `position: fixed` is laid out against the host out of view, never
    // against the window, where it would lie over the app while the render runs.
    Object.assign(host.style, { position: 'fixed', left: '-100000px', top: '0', pointerEvents: 'none', contain: 'layout paint' });

    container.dataset.theme = request.theme;
    container.style.width = `${request.width}px`;

    if (request.frame !== undefined) {
        // On the container, which the snapshot copies, and inside its width, as a node holds its padding inside its own.
        const { padding } = request.frame;

        Object.assign(container.style, { boxSizing: 'border-box', padding: `${padding.y}px ${padding.x}px` });
    }

    const ground = request.frame?.ground ?? request.ground;

    if (ground !== undefined) {
        // A property keeps the color as written, a `color-mix` of theme tokens too, and the ground reads it.
        container.style.setProperty('--render-ground', ground);
        container.style.backgroundColor = 'var(--render-ground)';
    }

    // Until the first commit of what it draws, so an empty container never reads as ready.
    const first = document.createElement('span');

    first.setAttribute(RENDER_PENDING, 'the first render');
    container.append(first);
    host.append(container);

    return { host, container };
}

function assertStage(): void {
    if (stages === 0) {
        throw new RenderError('unavailable', 'Rendering needs an open project in this window');
    }
}

/*
 * Draws one job at a time, with at most `RENDER_WAITING_MAX` waiting behind it, the bound the shell's print holds as
 * well. One more answers `limit` before it mounts or reads anything, so a batch started all at once costs the window
 * nothing past that bound.
 */
export async function renderOnStage<Value>(request: StageRequest, take: (container: HTMLElement) => Value | Promise<Value>): Promise<Value> {
    assertStage();

    if (renders > RENDER_WAITING_MAX) {
        throw new RenderError('limit', `This window already renders ${RENDER_WAITING_MAX + 1} at once`);
    }

    const before = turn;
    const done = Promise.withResolvers<void>();

    renders += 1;
    turn = before.then(() => done.promise);

    try {
        await before;
        assertStage();

        return await drawn(request, take);
    } finally {
        renders -= 1;
        done.resolve();
    }
}

/* One picture or font that never answers would otherwise hold the stage, and every render after it, for good. */
async function withinDeadline<Value>(work: Value | Promise<Value>, clock: ReadyClock, deadlineMs: number): Promise<Value> {
    const expired = Promise.withResolvers<never>();
    const timer = clock.setTimeout(
        () => expired.reject(new RenderError('timeout', `The document was not taken within ${Math.round(deadlineMs / 1000)} s`)),
        deadlineMs
    );

    try {
        return await Promise.race([work, expired.promise]);
    } finally {
        clock.clearTimeout(timer);
    }
}

async function drawn<Value>(request: StageRequest, take: (container: HTMLElement) => Value | Promise<Value>): Promise<Value> {
    const { host, container } = stageContainer(request);
    const job: Job = { id: nextId++, request, container, sources: { link: request.link, within: request.within, judge: request.judge } };

    document.body.append(host);
    setJobs([...jobs, job]);

    try {
        await waitUntilReady(containerPage(container), request.clock ?? pageClock(), request.deadlineMs);

        return await withinDeadline(take(container), request.clock ?? pageClock(), request.deadlineMs ?? RENDER_DEADLINE_MS);
    } finally {
        setJobs(jobs.filter((each) => each !== job));
        host.remove();
    }
}
